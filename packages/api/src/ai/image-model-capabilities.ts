import {
  AI_IMAGE_ASPECT_RATIOS,
  AI_IMAGE_BACKGROUNDS,
  AI_MAX_IMAGE_REFERENCES,
  type AiImageAspectRatio,
  type AiImageBackground,
} from "@beutl/core";
import {
  createPublicOpenRouterClient,
  toAiProviderError,
} from "./openrouter";
import { DEFAULT_AI_PROVIDER_ID } from "./providers/registry";
import { aiCapabilityKey } from "./providers/types";
import { listGatewayModelTypes } from "./providers/vercel-gateway/models";

// What each image model will accept, read from the provider.
//
// The same problem the video screens had: a fixed set of options produces
// requests the provider refuses after the usage is reserved. GPT Image-1 takes
// only 1:1, 3:2 and 2:3 — asking it for 16:9 comes back as
// `aspect_ratio: not supported` — while Seedream takes a dozen more, and only
// some models take a seed, a transparent background or a reference image.
//
// Unlike video, this is one request per model rather than one for the whole
// list: the provider publishes image capabilities per model endpoint.
// Fields in this public object are the union used to populate existing clients;
// they do not promise that their full Cartesian product is valid. The server
// retains endpoint correlation internally and validates the complete request.
export type AiImageModelCapabilities = {
  modelId: string;
  aspectRatios: AiImageAspectRatio[];
  // The backgrounds the model publishes, narrowed to the ones this service
  // knows how to ask for. Always holds "auto", which sends no field at all.
  backgrounds: AiImageBackground[];
  seed: boolean;
  // Whether a picture can be handed to the model at all, which every edit and
  // every image-to-image generation depends on.
  inputReferences: boolean;
  // How many, narrowed to what the price covers. Zero when the model takes
  // none.
  maxReferenceImages: number;
  // Whether a size can be asked for, which is what upscaling means here.
  resolution: boolean;
};

type UnsupportedImageRequestReason =
  | "aspectRatio"
  | "background"
  | "seed"
  | "referenceImages"
  | "resolution";

// Unauthenticated: the endpoint is public and the admin console reads it too,
// and that worker holds no provider credentials. Short-timed so a page never
// hangs on the provider.
// What an upscale asks the provider for. A model whose sizes stop short of it
// cannot serve that operation however the rest of the request is shaped.
const UPSCALE_RESOLUTION = "4K";

const REQUEST_TIMEOUT_MS = 5_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_CACHE_TTL_MS = 60 * 1000;

type CacheEntry = {
  expiresAt: number;
  capabilities: AiImageModelCapabilities | null;
};

const cache = new Map<string, CacheEntry>();

// One request lists every Gateway model, so the list is cached as a whole.
let gatewayTypes: {
  expiresAt: number;
  types: ReadonlyMap<string, string>;
} | null = null;

// The public capability object remains the compact union consumed by existing
// Web and C# clients. Request validation needs the correlation that union loses,
// so loaded objects retain their normalized provider endpoint shapes here without
// adding fields to the wire contract.
type ImageEndpointRequestShape = Omit<AiImageModelCapabilities, "modelId">;
const endpointRequestShapes = new WeakMap<
  AiImageModelCapabilities,
  readonly ImageEndpointRequestShape[]
>();

export function clearAiImageModelCapabilitiesCache(): void {
  cache.clear();
  gatewayTypes = null;
}

// Model ids are validated as "author/slug" before they are stored, so the first
// slash is the only separator.
function splitModelId(model: string): { author: string; slug: string } | null {
  const index = model.indexOf("/");
  if (index <= 0 || index === model.length - 1) return null;
  return { author: model.slice(0, index), slug: model.slice(index + 1) };
}

function rangeMaximum(descriptor: unknown): number | null {
  if (
    typeof descriptor === "object" &&
    descriptor !== null &&
    "type" in descriptor &&
    descriptor.type === "range" &&
    "max" in descriptor &&
    typeof descriptor.max === "number" &&
    Number.isFinite(descriptor.max) &&
    descriptor.max >= 0
  ) {
    return Math.floor(descriptor.max);
  }
  return null;
}

function enumValues(descriptor: unknown): string[] | null {
  if (
    typeof descriptor === "object" &&
    descriptor !== null &&
    "type" in descriptor &&
    descriptor.type === "enum" &&
    "values" in descriptor &&
    Array.isArray(descriptor.values)
  ) {
    return descriptor.values.filter(
      (value): value is string => typeof value === "string",
    );
  }
  return null;
}

function toEndpointRequestShape(
  supportedParameters: Record<string, unknown>,
  modelPublishesAspectRatios: boolean,
): ImageEndpointRequestShape {
  const supported = new Set(Object.keys(supportedParameters));
  const values = new Map<string, Set<string>>();
  for (const [name, descriptor] of Object.entries(supportedParameters)) {
    const listed = enumValues(descriptor);
    if (listed) values.set(name, new Set(listed));
  }

  const accepts = (name: string, value: string) => {
    const known = values.get(name);
    return known ? known.has(value) : supported.has(name);
  };
  const listedRatios = values.get("aspect_ratio");
  const aspectRatios = listedRatios && listedRatios.size > 0
    ? AI_IMAGE_ASPECT_RATIOS.filter((ratio) => listedRatios.has(ratio))
    : supported.has("aspect_ratio") || !modelPublishesAspectRatios
      ? [...AI_IMAGE_ASPECT_RATIOS]
      : [];
  const referenceMaximum = rangeMaximum(
    supportedParameters.input_references,
  );
  const inputReferences = supported.has("input_references");

  return {
    aspectRatios,
    backgrounds: AI_IMAGE_BACKGROUNDS.filter(
      (value) => value === "auto" || accepts("background", value),
    ),
    seed: supported.has("seed"),
    inputReferences,
    maxReferenceImages: inputReferences
      ? Math.min(
          referenceMaximum ?? AI_MAX_IMAGE_REFERENCES,
          AI_MAX_IMAGE_REFERENCES,
        )
      : 0,
    resolution: accepts("resolution", UPSCALE_RESOLUTION),
  };
}

// The public view is a union so existing clients retain every individual
// choice the router can serve. The endpoint shapes attached below preserve
// which choices can be made together for server-side pre-reservation checks.
function toCapabilities(
  modelId: string,
  endpoints: { supportedParameters: Record<string, unknown> }[],
): AiImageModelCapabilities {
  const supported = new Set<string>();
  const ratios = new Set<string>();
  let publishedReferences: number | null = null;
  // Which values each parameter takes, unioned across the endpoints. A
  // parameter that is not an enum has no values and is judged by its presence.
  const values = new Map<string, Set<string>>();
  for (const endpoint of endpoints) {
    for (const [name, descriptor] of Object.entries(
      endpoint.supportedParameters ?? {},
    )) {
      supported.add(name);
      const listed = enumValues(descriptor);
      if (listed) {
        const known = values.get(name) ?? new Set<string>();
        for (const value of listed) known.add(value);
        values.set(name, known);
      }
      if (name === "aspect_ratio") {
        for (const value of listed ?? []) ratios.add(value);
      }
      if (name === "input_references") {
        const maximum = rangeMaximum(descriptor);
        if (maximum !== null) {
          publishedReferences = Math.max(publishedReferences ?? 0, maximum);
        }
      }
    }
  }

  // A parameter that publishes values is judged by them; one that publishes
  // none states no restriction and is judged by its presence. An absent
  // parameter is a refusal either way.
  const accepts = (name: string, value: string) => {
    const known = values.get(name);
    return known ? known.has(value) : supported.has(name);
  };

  const capabilities: AiImageModelCapabilities = {
    modelId,
    // A model that publishes no ratios states no restriction, which leaves
    // every ratio this service knows how to ask for on offer.
    aspectRatios: ratios.size === 0
      ? [...AI_IMAGE_ASPECT_RATIOS]
      : AI_IMAGE_ASPECT_RATIOS.filter((ratio) => ratios.has(ratio)),
    // The values, not the key: GPT Image-1 publishes "auto" and "transparent"
    // while GPT Image-2 publishes "auto" and "opaque", so asking either for the
    // other's comes back as `background: not supported`.
    backgrounds: AI_IMAGE_BACKGROUNDS.filter(
      (value) => value === "auto" || accepts("background", value),
    ),
    seed: supported.has("seed"),
    inputReferences: supported.has("input_references"),
    // A model that publishes no count but takes references at all is trusted
    // for what this service is priced to send.
    maxReferenceImages: supported.has("input_references")
      ? Math.min(publishedReferences ?? AI_MAX_IMAGE_REFERENCES, AI_MAX_IMAGE_REFERENCES)
      : 0,
    // Upscaling asks for 4K; a model whose sizes stop at 2K cannot serve it.
    resolution: accepts("resolution", UPSCALE_RESOLUTION),
  };
  endpointRequestShapes.set(
    capabilities,
    endpoints.map((endpoint) =>
      toEndpointRequestShape(
        endpoint.supportedParameters ?? {},
        ratios.size > 0,
      )
    ),
  );
  return capabilities;
}

async function loadOne(
  modelId: string,
  now: number,
): Promise<AiImageModelCapabilities | null> {
  const cached = cache.get(modelId);
  if (cached && cached.expiresAt > now) return cached.capabilities;

  const parts = splitModelId(modelId);
  if (!parts) return null;
  try {
    const client = createPublicOpenRouterClient({
      timeoutMs: REQUEST_TIMEOUT_MS,
      maximumResponseBytes: MAX_RESPONSE_BYTES,
    });
    const response = await client.images.listModelEndpoints({
      author: parts.author,
      slug: parts.slug,
    });
    const capabilities = toCapabilities(
      modelId,
      response.endpoints.map((endpoint) => ({
        supportedParameters: endpoint.supportedParameters as Record<
          string,
          unknown
        >,
      })),
    );
    cache.set(modelId, { expiresAt: now + CACHE_TTL_MS, capabilities });
    return capabilities;
  } catch (error) {
    // An outage in the capability lookup must not take image generation
    // offline: callers read a missing entry as "no restriction known".
    console.warn(
      "Failed to read OpenRouter image model capabilities",
      modelId,
      toAiProviderError(error, "OpenRouter image model endpoints failed")
        .message,
    );
    cache.set(modelId, { expiresAt: now + FAILURE_CACHE_TTL_MS, capabilities: null });
    return null;
  }
}

/**
 * A model to look up, and who runs it.
 *
 * A bare id is read as the provider every registered row carried before the
 * column existed, so a caller with no catalog in hand keeps working.
 */
type AiImageModelRef = string | { modelId: string; provider: string };

// The Gateway catalog's modalities omit image inputs even for documented
// editors. The SDK accepting prompt.images is also not a model capability.
// Keep exact, verified model IDs here: an unknown model remains usable for
// text generation, but must not advertise image inputs. Mask-only models are
// not included because this adapter performs edits with a prompt and source.
// Sources and conservative reference allowances: docs/ai-gateway-image-inputs.md.
const GATEWAY_IMAGE_REFERENCE_LIMITS = new Map<string, number>([
  ["openai/gpt-image-1", 4],
  ["openai/gpt-image-1.5", 4],
  ["openai/gpt-image-2", 4],
  ["openai/gpt-image-2.5-flare", 4],
  ["openai/gpt-image-2.5-sunburst", 4],
  ["openai/gpt-image-2.6-sunburst", 4],
  ["bfl/flux-2-pro", 4],
  ["bfl/flux-2-flex", 4],
  ["bfl/flux-kontext-pro", 1],
  ["bfl/flux-kontext-max", 1],
  ["bytedance/seedream-4.0", 4],
  ["bytedance/seedream-4.5", 4],
  ["bytedance/seedream-5.5", 4],
  ["microsoft/mai-image-2.7", 4],
  ["spacexai/grok-imagine-image", 3],
]);

// Transparent output is a separate model capability from accepting an input
// image. Keep this exact rather than inferring it from the OpenAI family: the
// Gateway will forward the option for any id, but an unsupported model may
// ignore it and return an opaque result after the user has been charged.
const GATEWAY_TRANSPARENT_BACKGROUND_MODELS = new Set<string>([
  "openai/gpt-image-2",
  "openai/gpt-image-2.5-flare",
  "openai/gpt-image-2.5-sunburst",
  "openai/gpt-image-2.6-sunburst",
]);

async function loadGatewayModelTypes(
  now: number,
): Promise<ReadonlyMap<string, string>> {
  if (gatewayTypes && gatewayTypes.expiresAt > now) return gatewayTypes.types;
  let types: ReadonlyMap<string, string>;
  let ttl = CACHE_TTL_MS;
  try {
    types = await listGatewayModelTypes();
  } catch (error) {
    // Fails open like the OpenRouter lookup above: a list that could not be
    // read rules no model out.
    console.warn("Failed to read vercel-gateway model types", {
      message: error instanceof Error ? error.message : String(error),
    });
    types = new Map();
    ttl = FAILURE_CACHE_TTL_MS;
  }
  gatewayTypes = { expiresAt: now + ttl, types };
  return types;
}

function gatewayImageCapabilities(
  modelId: string,
  // What the Gateway lists the model as, or undefined when that is not known.
  listedType: string | undefined,
): AiImageModelCapabilities {
  const maxReferenceImages = Math.min(
    GATEWAY_IMAGE_REFERENCE_LIMITS.get(modelId) ?? 0,
    AI_MAX_IMAGE_REFERENCES,
  );
  return {
    modelId,
    // The image endpoint runs nothing listed as another type, so such a model
    // has no shape to offer.
    aspectRatios: listedType === undefined || listedType === "image"
      ? [...AI_IMAGE_ASPECT_RATIOS]
      : [],
    // OpenAI provider options pass through the Gateway, but only exact models
    // verified for transparent output may advertise it.
    backgrounds: GATEWAY_TRANSPARENT_BACKGROUND_MODELS.has(modelId)
      ? ["auto", "transparent"]
      : ["auto"],
    seed: true,
    inputReferences: maxReferenceImages > 0,
    maxReferenceImages,
    // No upscale surface, which is what `resolution` stands for here.
    resolution: false,
  };
}

// One lookup per model, in parallel and cached, because a provider publishes
// image capabilities per model rather than as one list.
export async function loadAiImageModelCapabilities(
  models: readonly AiImageModelRef[],
  now = Date.now(),
): Promise<Map<string, AiImageModelCapabilities>> {
  // Keyed by provider and id together: the catalog only makes an id unique
  // within one operation, so the same id can be registered against OpenRouter
  // for one and against the Gateway for another. Those name different
  // endpoints, and keeping only the first one seen answers the other with
  // limits it does not have.
  const wanted = new Map<string, { modelId: string; provider: string }>();
  for (const model of models) {
    const modelId = typeof model === "string" ? model : model.modelId;
    const provider =
      typeof model === "string" ? DEFAULT_AI_PROVIDER_ID : model.provider;
    wanted.set(aiCapabilityKey(provider, modelId), { modelId, provider });
  }
  // A model with a verified allowance has been run through the image endpoint,
  // which leaves only the others to be looked up.
  const types = [...wanted.values()].some(
      ({ modelId, provider }) =>
        provider === "vercel-gateway" &&
        !GATEWAY_IMAGE_REFERENCE_LIMITS.has(modelId),
    )
    ? loadGatewayModelTypes(now)
    : null;
  const loaded = await Promise.all(
    [...wanted].map(async ([key, { modelId, provider }]) =>
      provider === "vercel-gateway"
        ? ([
            key,
            gatewayImageCapabilities(modelId, (await types)?.get(modelId)),
          ] as const)
        : ([key, await loadOne(modelId, now)] as const),
    ),
  );
  return new Map(
    loaded.filter((entry): entry is [string, AiImageModelCapabilities] =>
      entry[1] !== null,
    ),
  );
}

/**
 * The capabilities of one catalog entry, or undefined when the provider lists
 * none.
 *
 * The counterpart of {@link videoCapabilityOf}: the provider is part of the
 * lookup because two entries sharing a model id under different providers are
 * different endpoints.
 */
export function imageCapabilityOf(
  capabilities: ReadonlyMap<string, AiImageModelCapabilities>,
  model: { modelId: string; provider: string },
): AiImageModelCapabilities | undefined {
  return capabilities.get(aiCapabilityKey(model.provider, model.modelId));
}

// Why the provider would refuse this request, or null if nothing rules it out.
// An unknown model yields null: the catalog decides which models exist, and
// refusing one merely missing from a stale lookup would take it offline.
export function unsupportedImageRequestReason(
  capabilities: AiImageModelCapabilities | undefined,
  request: {
    aspectRatio?: string;
    background?: AiImageBackground;
    seed?: number;
    // How many pictures the request carries.
    referenceImages?: number;
    resolution?: boolean;
  },
): UnsupportedImageRequestReason | null {
  if (!capabilities) return null;
  const unionReason = unsupportedImageRequestReasonForShape(
    capabilities,
    request,
  );
  if (unionReason) return unionReason;

  const endpointShapes = endpointRequestShapes.get(capabilities);
  if (!endpointShapes) return null;
  for (const endpoint of endpointShapes) {
    if (unsupportedImageRequestReasonForShape(endpoint, request) === null) {
      return null;
    }
  }

  // Every individual value exists in the public union, but no provider
  // endpoint accepts this combination. The caller exposes one generic
  // unsupported-request error, so use the first endpoint's deterministic
  // reason without widening the public reason contract.
  return endpointShapes.length > 0
    ? unsupportedImageRequestReasonForShape(endpointShapes[0], request) ??
      "aspectRatio"
    : request.referenceImages !== undefined && request.referenceImages > 0
      ? "referenceImages"
      : request.resolution === true
        ? "resolution"
        : request.seed !== undefined
          ? "seed"
          : request.background !== undefined && request.background !== "auto"
            ? "background"
            : "aspectRatio";
}

function unsupportedImageRequestReasonForShape(
  capabilities: ImageEndpointRequestShape,
  request: {
    aspectRatio?: string;
    background?: AiImageBackground;
    seed?: number;
    referenceImages?: number;
    resolution?: boolean;
  },
): UnsupportedImageRequestReason | null {
  if (
    request.aspectRatio !== undefined &&
    !capabilities.aspectRatios.includes(request.aspectRatio as AiImageAspectRatio)
  ) {
    return "aspectRatio";
  }
  // Asking for a background the model does not publish is a refusal; "auto"
  // leaves it to the model and is always fine.
  if (
    request.background !== undefined &&
    request.background !== "auto" &&
    !capabilities.backgrounds.includes(request.background)
  ) {
    return "background";
  }
  if (request.seed !== undefined && !capabilities.seed) return "seed";
  if (
    request.referenceImages !== undefined &&
    request.referenceImages > capabilities.maxReferenceImages
  ) {
    return "referenceImages";
  }
  if (request.resolution === true && !capabilities.resolution) return "resolution";
  return null;
}

// Whether the model can serve the operation at all. An edit hands the model a
// picture, so one that takes no reference image is registered and unusable
// however the request is shaped.
export function isImageModelUsable(
  capabilities: AiImageModelCapabilities | undefined,
  requires: {
    referenceImages?: boolean;
    resolution?: boolean;
    // The background the operation always asks for. Removing one is asking for
    // a transparent background, and a model offering only auto and opaque would
    // refuse every such request.
    background?: AiImageBackground | undefined;
  } = {},
): boolean {
  if (!capabilities) return true;
  const endpointShapes = endpointRequestShapes.get(capabilities);
  return endpointShapes
    ? endpointShapes.some((endpoint) =>
        isImageEndpointUsable(endpoint, requires)
      )
    : isImageEndpointUsable(capabilities, requires);
}

/**
 * Whether the model can serve a single request of one image operation.
 *
 * The counterpart of `isVideoModelUsable`, and asked by every place that offers
 * a model: an edit always hands over a picture, upscaling always asks for a
 * size, and removing a background always asks for a transparent one.
 */
export function isImageModelUsableFor(
  capabilities: AiImageModelCapabilities | undefined,
  operation: string,
): boolean {
  return isImageModelUsable(capabilities, {
    referenceImages: operation.startsWith("image.edit."),
    resolution: operation === "image.edit.upscale",
    background: operation === "image.edit.remove_background"
      ? "transparent"
      : undefined,
  });
}

function isImageEndpointUsable(
  capabilities: ImageEndpointRequestShape,
  requires: {
    referenceImages?: boolean;
    resolution?: boolean;
    background?: AiImageBackground | undefined;
  },
): boolean {
  // Generation always supplies an aspect ratio. Edit operations identify
  // themselves by requiring an input image and do not send that parameter.
  if (
    requires.referenceImages !== true &&
    capabilities.aspectRatios.length === 0
  ) {
    return false;
  }
  if (requires.referenceImages === true && capabilities.maxReferenceImages < 1) {
    return false;
  }
  if (requires.resolution === true && !capabilities.resolution) return false;
  return requires.background === undefined ||
    requires.background === "auto" ||
    capabilities.backgrounds.includes(requires.background);
}
