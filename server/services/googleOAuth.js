const crypto = require('crypto');
const { OAuth2Client, CodeChallengeMethod } = require('google-auth-library');
const env = require('../config/env');

// 登入流程只要求 openid / email / profile，且不要求 offline（不取得 Refresh Token）
const LOGIN_SCOPES = ['openid', 'email', 'profile'];

const oauthClient = new OAuth2Client({
  clientId: env.google.clientId,
  clientSecret: env.google.clientSecret,
  redirectUri: env.google.redirectUri,
});

// 建立授權網址，同時產生 state（防 CSRF）與 PKCE verifier
async function buildAuthRequest() {
  const { codeVerifier, codeChallenge } = await oauthClient.generateCodeVerifierAsync();
  const state = crypto.randomBytes(24).toString('hex');
  const url = oauthClient.generateAuthUrl({
    scope: LOGIN_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    prompt: 'select_account',
  });
  return { url, state, codeVerifier };
}

// 以授權碼換取 ID Token，並驗證簽章、audience、發行者與有效期限
async function verifyAuthCode(code, codeVerifier) {
  const { tokens } = await oauthClient.getToken({ code, codeVerifier });
  if (!tokens.id_token) throw new Error('Google 未回傳 id_token');
  const ticket = await oauthClient.verifyIdToken({
    idToken: tokens.id_token,
    audience: env.google.clientId,
  });
  return ticket.getPayload(); // { sub, email, email_verified, name, picture, ... }
}

module.exports = { buildAuthRequest, verifyAuthCode };
