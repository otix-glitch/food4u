export default ({ config }) => {
  const production = process.env.APP_VARIANT === 'production';
  const demo = process.env.APP_VARIANT === 'demo';
  const androidPackage = process.env.ANDROID_PACKAGE || config.android?.package;
  const iosBundleIdentifier = process.env.IOS_BUNDLE_IDENTIFIER || config.ios?.bundleIdentifier;
  const privacyPolicyUrl = process.env.PRIVACY_POLICY_URL || '';
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || '';

  if (process.env.APP_VARIANT === 'demo') {
    if (!isHttpsUrl(apiUrl)) {
      throw new Error('Set EXPO_PUBLIC_API_URL to the deployed HTTPS preview API before creating a demo build.');
    }
  }

  if (production) {
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(androidPackage || '')) {
      throw new Error('Set ANDROID_PACKAGE to your confirmed, unique Android application ID before production builds.');
    }
    if (!/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/.test(iosBundleIdentifier || '')) {
      throw new Error('Set IOS_BUNDLE_IDENTIFIER to your confirmed, unique iOS bundle ID before production builds.');
    }
    if (!isHttpsUrl(apiUrl)) {
      throw new Error('Set EXPO_PUBLIC_API_URL to the deployed HTTPS API before production builds.');
    }
    if (!isHttpsUrl(privacyPolicyUrl)) {
      throw new Error('Set PRIVACY_POLICY_URL to your public HTTPS privacy policy before production builds.');
    }
  }

  return {
    ...config,
    name: demo ? 'Food 4 U Demo' : config.name,
    android: {
      ...config.android,
      package: androidPackage,
    },
    ios: {
      ...config.ios,
      bundleIdentifier: iosBundleIdentifier,
    },
    extra: {
      ...config.extra,
      privacyPolicyUrl: privacyPolicyUrl || null,
    },
  };
};

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
