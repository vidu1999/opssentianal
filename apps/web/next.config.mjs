/** @type {import('next').NextConfig} */
const internalApiUrl = process.env.INTERNAL_API_URL || 'http://127.0.0.1:4000';

const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@opssentinel/shared-types', '@opssentinel/api-contracts'],
  async rewrites() {
    return [
      {
        source: '/api/v1/:path*',
        destination: `${internalApiUrl}/api/v1/:path*`,
      },
      {
        source: '/prometheus-metrics',
        destination: `${internalApiUrl}/metrics`,
      },
    ];
  },
};

export default nextConfig;
