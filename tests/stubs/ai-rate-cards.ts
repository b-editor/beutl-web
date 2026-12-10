// Fixed copies of the public rate cards the AI code reads before it reserves
// usage, so a contract test prices a request the same way on every run.
//
// The bodies keep the providers' wire shapes, because the OpenRouter SDK and
// the Gateway parsers validate them. The usage units asserted in the tests
// that call useFixedAiRateCards() follow from these prices at the default
// $0.01 per usage unit and the 20% reservation buffer.
import { afterEach, beforeEach, expect, vi } from "vite-plus/test";
import { clearAiImageModelCapabilitiesCache } from "../../packages/api/src/ai/image-model-capabilities";
import { clearAiModelPricingCache } from "../../packages/api/src/ai/model-pricing";

type TokenPrice = { prompt: string; completion: string };

type AiRateCardOptions = {
  /** OpenRouter text models a file registers besides the built-in ones. */
  openRouterTokenPrices?: Record<string, TokenPrice>;
  /**
   * Model ids a file registers that no provider serves. Their lookups get the
   * provider's own 404, which prices the request from the catalog's priceUnits.
   */
  unknownModels?: readonly string[];
};

function openRouterImageEndpoints(
  id: string,
  pricing: { billable: string; unit: string; cost_usd: number }[],
  supportedParameters: Record<string, unknown>,
) {
  const provider = id.split("/")[0];
  return {
    id,
    endpoints: [
      {
        provider_name: provider,
        provider_slug: provider,
        provider_tag: provider,
        supported_parameters: supportedParameters,
        allowed_passthrough_parameters: [],
        supports_streaming: false,
        pricing,
      },
    ],
  };
}

const OPENROUTER_IMAGE_ENDPOINTS: Record<string, unknown> = {
  // A square image is 1,056 output tokens ($0.04224) and each reference image
  // 1,056 input tokens ($0.01056); an edit has no ratio and is sized at the
  // largest output, 1,584 tokens.
  "openai/gpt-image-1": openRouterImageEndpoints(
    "openai/gpt-image-1",
    [
      { billable: "input_image", unit: "token", cost_usd: 0.00001 },
      { billable: "input_text", unit: "token", cost_usd: 0.000005 },
      { billable: "output_image", unit: "token", cost_usd: 0.00004 },
    ],
    {
      input_references: { type: "range", min: 0, max: 16 },
      background: { type: "enum", values: ["auto", "transparent"] },
    },
  ),
  // The $0 input image is what the provider publishes. The estimator reads it
  // as no usable price, so an upscale is reserved at the catalog's priceUnits.
  "bytedance-seed/seedream-4.5": openRouterImageEndpoints(
    "bytedance-seed/seedream-4.5",
    [
      { billable: "output_image", unit: "image", cost_usd: 0.04 },
      { billable: "input_image", unit: "image", cost_usd: 0 },
    ],
    {
      resolution: { type: "enum", values: ["1K", "2K", "4K"] },
      input_references: { type: "range", min: 0, max: 14 },
    },
  ),
};

const OPENROUTER_TOKEN_PRICES: Record<string, TokenPrice> = {
  // Per second of audio: $0.0001998 for each started minute.
  "openai/whisper-large-v3-turbo": { prompt: "0.00000333", completion: "0" },
  // $0.002 per 1,000 characters at one token per character each way.
  "openai/gpt-4.1-mini": { prompt: "0.0000004", completion: "0.0000016" },
};

function openRouterModel(id: string, pricing: TokenPrice) {
  return {
    data: {
      id,
      canonical_slug: id,
      name: id,
      created: 1,
      context_length: 128000,
      architecture: {
        modality: "text->text",
        input_modalities: ["text"],
        output_modalities: ["text"],
        tokenizer: "GPT",
        instruct_type: null,
      },
      links: { details: `/api/v1/models/${id}/endpoints` },
      endpoints: ["/api/v1/chat/completions"],
      per_request_limits: null,
      default_parameters: {},
      supported_parameters: [],
      supported_voices: null,
      top_provider: {
        context_length: 128000,
        max_completion_tokens: 32768,
        is_moderated: false,
      },
      pricing,
    },
  };
}

// The list also answers the capability lookup, so it carries what the model
// accepts and not only its price: $0.40 per second with audio.
const OPENROUTER_VIDEO_MODELS = {
  data: [
    {
      id: "google/veo-3.1",
      canonical_slug: "google/veo-3.1-20260320",
      name: "Google: Veo 3.1",
      created: 1774277148,
      supported_resolutions: ["720p", "1080p", "4K"],
      supported_aspect_ratios: ["16:9", "9:16"],
      supported_sizes: ["1280x720", "1080x1920", "1920x1080", "720x1280", "3840x2160", "2160x3840"],
      supported_durations: [4, 6, 8],
      supported_frame_images: ["first_frame", "last_frame"],
      supported_qualities: null,
      supported_tasks: null,
      required_input_modalities: ["text"],
      upscale_factor: null,
      creativity: null,
      generate_audio: true,
      seed: true,
      pricing_skus: {
        duration_seconds_with_audio: "0.40",
        duration_seconds_with_audio_4k: "0.60",
        duration_seconds_without_audio: "0.20",
        duration_seconds_without_audio_4k: "0.40",
      },
      allowed_passthrough_parameters: [],
    },
  ],
};

// The built-in source-video models, which only the Gateway serves. Its model
// list is read for what they accept and its per-model route for their rates.
const GATEWAY_VIDEO_MODELS = [
  {
    id: "spacexai/grok-imagine-video",
    capabilities: {
      supported_operations: [
        "text-to-video",
        "image-to-video",
        "reference-to-video",
        "video-editing",
        "extend-video",
      ],
      supported_resolutions: ["480p", "720p"],
      supported_aspect_ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"],
      supported_durations_seconds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      generate_audio: true,
      input_limits: {
        image: { max_count: 5 },
        video: { max_count: 1, min_duration_seconds: 2, max_duration_seconds: 8.7 },
      },
    },
    videoDurationPricing: [
      { resolution: "480p", cost_per_second: "0.05" },
      { resolution: "720p", cost_per_second: "0.07" },
    ],
  },
  {
    id: "klingai/kling-v3.0-motion-control",
    capabilities: {
      supported_operations: ["motion-control"],
      supported_resolutions: ["720p", "1080p"],
      supported_aspect_ratios: ["16:9", "9:16", "1:1"],
      supported_durations_seconds: Array.from({ length: 28 }, (_, index) => index + 3),
      generate_audio: false,
      input_limits: {
        text: { max_chars: 2500 },
        image: { max_count: 1, max_file_size_mb: 10 },
        video: {
          max_count: 1,
          max_file_size_mb: 100,
          min_duration_seconds: 3,
          max_duration_seconds: 30,
        },
      },
    },
    videoDurationPricing: [
      { mode: "std", cost_per_second: "0.126" },
      { mode: "pro", cost_per_second: "0.168" },
    ],
  },
];

function notFound(body: unknown): Response {
  return Response.json(body, { status: 404 });
}

function rateCardFor(
  url: URL,
  tokenPrices: Record<string, TokenPrice>,
  unknownModels: ReadonlySet<string>,
): Response | undefined {
  if (url.origin === "https://openrouter.ai") {
    const image = /^\/api\/v1\/images\/models\/(.+)\/endpoints$/.exec(url.pathname)?.[1];
    if (image && Object.hasOwn(OPENROUTER_IMAGE_ENDPOINTS, image)) {
      return Response.json(OPENROUTER_IMAGE_ENDPOINTS[image]);
    }
    if (image && unknownModels.has(image)) {
      return notFound({
        error: { message: `No image model found for "${image}"`, code: 404 },
      });
    }
    const model = /^\/api\/v1\/model\/(.+)$/.exec(url.pathname)?.[1];
    if (model && Object.hasOwn(tokenPrices, model)) {
      return Response.json(openRouterModel(model, tokenPrices[model]));
    }
    if (model && unknownModels.has(model)) {
      return notFound({
        error: { message: `Model not found: ${model}`, code: 404 },
      });
    }
    if (url.pathname === "/api/v1/videos/models") {
      return Response.json(OPENROUTER_VIDEO_MODELS);
    }
  }
  if (url.origin === "https://ai-gateway.vercel.sh") {
    if (url.pathname === "/v1/models") {
      return Response.json({
        data: GATEWAY_VIDEO_MODELS.map((model) => ({
          id: model.id,
          type: "video",
          video_capabilities: model.capabilities,
          pricing: { video_duration_pricing: model.videoDurationPricing },
        })),
      });
    }
    const id = /^\/v1\/models\/(.+)\/endpoints$/.exec(url.pathname)?.[1];
    const model = GATEWAY_VIDEO_MODELS.find((candidate) => candidate.id === id);
    if (model) {
      return Response.json({
        data: {
          id: model.id,
          endpoints: [
            {
              pricing: {
                prompt: "0",
                completion: "0",
                video_duration_pricing: model.videoDurationPricing,
              },
            },
          ],
        },
      });
    }
    if (id && unknownModels.has(id)) {
      return notFound({
        error: {
          message: `The model '${id}' does not exist`,
          type: "model_not_found",
          param: null,
          code: "model_not_found",
        },
      });
    }
  }
  return undefined;
}

/**
 * Answers every rate-card and model-capability lookup in the calling file (or
 * describe block) from the fixed cards above, for the built-in models.
 */
export function useFixedAiRateCards({
  openRouterTokenPrices = {},
  unknownModels = [],
}: AiRateCardOptions = {}): void {
  const tokenPrices = { ...OPENROUTER_TOKEN_PRICES, ...openRouterTokenPrices };
  const unknown = new Set(unknownModels);
  const unfaked: string[] = [];

  beforeEach(() => {
    clearAiModelPricingCache();
    clearAiImageModelCapabilitiesCache();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : null;
      const url = request ? request.url : String(input);
      const method = (request?.method ?? init?.method ?? "GET").toUpperCase();
      const card =
        method === "GET" && URL.canParse(url)
          ? rateCardFor(new URL(url), tokenPrices, unknown)
          : undefined;
      if (card) return card;
      unfaked.push(`${method} ${url}`);
      throw new Error(`No rate card is faked for ${method} ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearAiModelPricingCache();
    clearAiImageModelCapabilitiesCache();
    // The pricing code turns a failed lookup into the catalog's flat price, so
    // the error thrown above never reaches the test: fail it here instead.
    expect(unfaked.splice(0), "requests no rate card is faked for").toEqual([]);
  });
}
