module.exports = {
  adapterPath: require.resolve('@aws-amplifygen3/adapter-nextjs'), outputFileTracingRoot: __dirname, poweredByHeader: false,
  serverExternalPackages: ['argon2', '@sentry/node'],
  async rewrites() {
    return { fallback: [{source: '/:path*', destination: '/api/shell'}] };
  },
  async headers() {
    return [{source:'/:path*', headers:[
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'X-Frame-Options',value:'DENY'},
      {key:'Referrer-Policy',value:'strict-origin-when-cross-origin'},
      {key:'Permissions-Policy',value:'camera=(self), microphone=(), geolocation=(self), payment=()'}
    ]}];
  }
};
