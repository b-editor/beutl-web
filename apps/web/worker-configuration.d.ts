/* eslint-disable */
// Application bindings after worker.js resolves Secrets Store values to strings.
// Keep only the bindings consumed by the application here; the full generated
// runtime declarations are supplied by @cloudflare/workers-types.
declare namespace Cloudflare {
	interface Env {
		NEXT_INC_CACHE_R2_BUCKET: R2Bucket;
		BEUTL_R2_BUCKET: R2Bucket;
		IMAGES: ImagesBinding;
		BEUTL_IMAGE_FREE_TRANSFORMS_ENABLED?: string;
		AI_IMAGE_WORKER: Fetcher /* beutl-ai-images */;
		WORKER_SELF_REFERENCE: Fetcher /* beutl-web */;
		BEUTL_DATABASE_HYPERDRIVE: Hyperdrive;
		BEUTL_GIT_REPOSITORIES: DurableObjectNamespace;
		BEUTL_PREVIEW_SESSIONS: DurableObjectNamespace;
		BEUTL_REMOTE_RELAYS: DurableObjectNamespace;
		// TURN credentials are resolved lazily by the preview Durable Object.
		PREVIEW_TURN_KEY_ID?: string | { get(): Promise<string> };
		PREVIEW_TURN_API_TOKEN?: string | { get(): Promise<string> };
		BEUTL_GIT_ENABLED?: string;
		BEUTL_S3_ENDPOINT?: string;
		BEUTL_S3_REGION?: string;
		BEUTL_S3_BUCKET?: string;
		BEUTL_S3_ACCESS_KEY_ID?: string;
		BEUTL_S3_SECRET_ACCESS_KEY?: string;
		BEUTL_S3_SESSION_TOKEN?: string;
		BEUTL_S3_FORCE_PATH_STYLE?: string;
		ASSETS: Fetcher;
	}
}
interface CloudflareEnv extends Cloudflare.Env {}
