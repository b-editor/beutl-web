-- Lets the Beutl mobile app sign in through the first-party native client. iOS returns from the
-- system browser sheet (ASWebAuthenticationSession) on a private-use URI scheme named after the
-- app's bundle ID (RFC 8252 section 7.1). Better Auth matches it exactly, and PKCE and
-- DPoP-bound tokens apply as they do for the desktop's loopback redirect.
UPDATE "OauthClient"
SET
  "redirectUris" = array_append("redirectUris", 'net.beditor.beutl-mobile:/oauth2/callback'),
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "clientId" = 'beutl-desktop'
  AND NOT ('net.beditor.beutl-mobile:/oauth2/callback' = ANY ("redirectUris"));
