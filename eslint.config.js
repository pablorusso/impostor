import nextConfig from 'eslint-config-next/core-web-vitals';

const config = [
  ...nextConfig,
  {
    rules: {
      '@next/next/no-html-link-for-pages': 'off',
      // Internal navigations assign window.location on purpose: the full page load
      // drops the client state and the Pusher connection of the game being left.
      '@next/next/no-location-assign-relative-destination': 'off'
    }
  }
];

export default config;
