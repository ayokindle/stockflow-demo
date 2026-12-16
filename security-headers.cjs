const helmet = require('helmet');

// Google Identity Services needs its own script, style, frame and connect URLs.
// Inline styles stay allowed because Google's button and our markup use them;
// inline scripts and inline event handlers are blocked.
module.exports = function securityHeaders({ production = process.env.NODE_ENV === 'production' } = {}) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://accounts.google.com/gsi/client'],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/style'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'https://accounts.google.com/gsi/'],
        frameSrc: ['https://accounts.google.com/gsi/'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    // HTTPS is only guaranteed in production. Subdomains are left out because the
    // host may serve webmail or cPanel on them.
    strictTransportSecurity: production ? { maxAge: 31536000, includeSubDomains: false } : false,
    xFrameOptions: { action: 'deny' },
    // The default, same-origin, breaks the Google sign-in popup.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
  });
};
