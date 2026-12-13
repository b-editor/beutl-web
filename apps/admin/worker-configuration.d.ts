/* eslint-disable */
// Application bindings after worker.js resolves Secrets Store values to strings.
interface CloudflareEnv {
	BEUTL_R2_BUCKET: R2Bucket;
	BEUTL_DATABASE_HYPERDRIVE: Hyperdrive;
	ASSETS: Fetcher;
}
