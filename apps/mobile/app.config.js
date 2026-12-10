// Adds to app.json what depends on files that stay out of git.
/* global __dirname */
const fs = require('fs');
const path = require('path');

// Firebase's config for push notifications (see .gitignore). A checkout without it still builds:
// the app then simply gets no push token. GOOGLE_SERVICES_JSON can point at it from elsewhere.
const GOOGLE_SERVICES = './google-services.json';

module.exports = ({ config }) => {
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON ||
    (fs.existsSync(path.join(__dirname, GOOGLE_SERVICES)) ? GOOGLE_SERVICES : undefined);
  if (!googleServicesFile) return config;
  return { ...config, android: { ...config.android, googleServicesFile } };
};
