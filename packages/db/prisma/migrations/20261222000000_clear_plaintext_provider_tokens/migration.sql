-- Better Auth now encrypts the access and refresh tokens of GitHub and Google before it stores
-- them, but a token saved earlier stays in plain text until its user signs in with that provider
-- again. Nothing reads these tokens, so clear them. Apply this after the release that encrypts:
-- the previous release would store plain text again.
UPDATE "Account"
SET "accessToken" = NULL, "refreshToken" = NULL
WHERE "accessToken" IS NOT NULL OR "refreshToken" IS NOT NULL;
