import type { NextConfig } from "next";
import packageJson from "./package.json";

const nextConfig: NextConfig = {
  // The footer version badge reads this, so the site always shows the package.json version
  env: {
    NEXT_PUBLIC_APP_VERSION: packageJson.version,
  },
  async redirects() {
    return [
      // /binder used to be the collection page; links that open a card there now belong on /collection
      {
        source: '/binder',
        has: [{ type: 'query', key: 'expand' }],
        destination: '/collection',
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
