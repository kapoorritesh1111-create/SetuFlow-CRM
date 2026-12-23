export default {poweredByHeader:false,experimental:{cpus:1},
 async headers(){return [{source:'/:path*',headers:[
  {key:'Referrer-Policy',value:'no-referrer'},{key:'X-Content-Type-Options',value:'nosniff'},
  {key:'X-Frame-Options',value:'DENY'},{key:'Permissions-Policy',value:'camera=(self), microphone=(self), display-capture=(self)'},
  {key:'X-Robots-Tag',value:'noindex, nofollow'},
  {key:'Content-Security-Policy',value:"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}
 ]}];}
};
