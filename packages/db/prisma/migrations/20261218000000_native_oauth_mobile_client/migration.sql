-- Registers the Beutl mobile app as its own first-party native OAuth client, so consent and
-- connected apps name it separately from the desktop client. Installed mobile builds that
-- still use the desktop client's mobile redirect URI keep working through the previous
-- migration's addition to "beutl-desktop".
INSERT INTO "OauthClient" (
  "id", "clientId", "name", "tokenEndpointAuthMethod", "applicationType",
  "redirectUris", "scopes", "grantTypes", "responseTypes", "requirePKCE",
  "dpopBoundAccessTokens", "skipConsent", "disabled", "createdAt", "updatedAt"
) VALUES (
  'beutl-mobile', 'beutl-mobile', 'Beutl Mobile', 'none', 'native',
  ARRAY['net.beditor.beutl-mobile:/oauth2/callback'],
  ARRAY['beutl:desktop', 'offline_access'], ARRAY['authorization_code', 'refresh_token'],
  ARRAY['code'], true, true, false, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
)
ON CONFLICT ("clientId") DO NOTHING;
