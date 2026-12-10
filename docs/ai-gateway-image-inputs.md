# Gateway image-input compatibility

Checked against Vercel's model pages on 2026-09-21, and by live requests for
the rows that say so. The Gateway model API currently reports text-only input
modalities for documented image editors, and its generic SDK image prompt does
not establish support in an individual model. `gatewayImageCapabilities`
therefore uses exact model IDs with explicit image-input allowances. Unlisted
models receive `inputReferences: false` and `maxReferenceImages: 0`; their plain
text-to-image capability is unchanged.

These are this service's conservative allowances, capped at four images,
not a claim about every provider's full maximum. Kontext is limited to a
single source for its documented iterative editing workflow.

| Model ID                        | Allowed source/reference images | Evidence                                                                     |
| ------------------------------- | ------------------------------: | ---------------------------------------------------------------------------- |
| `openai/gpt-image-1`            |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/gpt-image-1)        |
| `openai/gpt-image-1.5`          |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/gpt-image-1.5)      |
| `openai/gpt-image-2`            |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/gpt-image-2)        |
| `openai/gpt-image-2.5-flare`    |                               4 | Live request, 2026-12-04                                                     |
| `openai/gpt-image-2.5-sunburst` |                               4 | Live request, 2026-12-04                                                     |
| `openai/gpt-image-2.6-sunburst` |                               4 | Live request, 2026-12-04                                                     |
| `bfl/flux-2-pro`                |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/flux-2-pro)         |
| `bfl/flux-2-flex`               |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/flux-2-flex)        |
| `bfl/flux-kontext-pro`          |                               1 | [Vercel model page](https://vercel.com/ai-gateway/models/flux-kontext-pro)   |
| `bfl/flux-kontext-max`          |                               1 | [Vercel model page](https://vercel.com/ai-gateway/models/flux-kontext-max)   |
| `bytedance/seedream-4.0`        |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/seedream-4.0)       |
| `bytedance/seedream-4.5`        |                               4 | [Vercel model page](https://vercel.com/ai-gateway/models/seedream-4.5)       |
| `bytedance/seedream-5.5`        |                               4 | Live request, 2026-12-04                                                     |
| `microsoft/mai-image-2.7`       |                               4 | Live request, 2026-12-04                                                     |
| `spacexai/grok-imagine-image`   |                               3 | [Vercel model page](https://vercel.com/ai-gateway/models/grok-imagine-image) |

Before adding an ID or increasing its allowance, verify that the Gateway
supports the adapter's plain `prompt: { text, images }` path for that exact
model. A mask-only editing endpoint or support on another provider is not
sufficient. Update this evidence and the capability tests together. Do not
infer support from a family prefix or from the SDK's generic request type.

The live requests went through `generateGatewayImage` with four reference
pictures, each a shape, colour and character the prompt never mentioned. A row
was added when all four could be recognized in the result, character included,
and the result was a PNG.

`spacexai/grok-imagine-image-2.0` read its references as well and is left out
because it answers in JPEG. Image generation stores only PNG, so a request on
that model fails after the provider has charged for it, with or without
references.

GPT Image 2.5 Sunburst ignored `aspectRatio`, as GPT Image 2 does: a 16:9
request came back as 2098×750. Register these models for `image.generate` with
the size mode that sends about 1K, which returned 2048×1152 on 2.5 Flare,
2.5 Sunburst and 2.6 Sunburst.

## Models the image and video endpoints refuse

The Gateway's [model list](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api)
gives each model a `type`, and the type decides which endpoint runs it. Google's
Nano Banana and Gemini Omni models make pictures and video but are listed as
`language`, and the endpoints this service calls answer 400 to them:

```text
Model 'google/gemini-omni-1.2-flash' is a language model, not a video model.
Model 'google/gemini-nano-banana-2.1' is a language model, not an image model.
```

A model listed under another type is therefore reported as unable to serve any
operation. One the list does not name is still left alone, as it is when the
list cannot be read. An ID in the table above has been run through the image
endpoint, so its type is not looked up.

## Transparent output

`openai/gpt-image-2` was the first model verified here for the
background-removal path. [OpenAI documents transparent output for the model](https://developers.openai.com/api/docs/guides/image-generation)
in preview when `background: "transparent"` is paired with PNG or WebP.
[AI Gateway forwards options under the actual provider name](https://ai-sdk.dev/providers/ai-sdk-providers/ai-gateway#provider-options),
so the adapter requests a transparent PNG and supplies a background-removal
instruction alongside the source image. The same request returned a transparent
background on GPT Image 2.5 Flare, 2.5 Sunburst and 2.6 Sunburst on 2026-12-04.
Other Gateway image models continue to advertise only `auto` until their
transparent-output behavior is verified independently.

## Outpainting input boundary

Gateway outpainting is supported only by the Web workflow, which expands the
source into a transparent canvas before submitting the edit. The v3 image-edit
API accepts raw source images and does not perform that expansion, so Gateway
outpainting models are omitted from API capabilities and availability and new
requests are rejected before reserving usage or calling the provider. Native
OpenRouter outpainting, other Gateway edits, and retrieval of previously paid
results remain available. Do not re-enable this raw-image API path without
server-side canvas preparation or a validated expanded-input contract.

The expanded canvas is transparent where the picture is to grow. GPT Image 2
paints over that area by itself. GPT Image 2.5 Sunburst returned it still
transparent, and with `background: "opaque"` alone painted a checkerboard on it
in three of four requests; passing the canvas as a mask as well did not help.
The adapter therefore sends the opaque background together with an instruction
that says what the area is for. With both, all eight requests to 2.5 Sunburst
and the ones to GPT Image 2, 2.5 Flare, 2.6 Sunburst, MAI-Image-2.7 and
Seedream 5.5 were painted out to every edge (2026-12-04).
