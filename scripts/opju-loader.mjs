// Node 24 test/evidence loader: strip TypeScript and resolve the app's extensionless imports.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      try { return nextResolve(`${specifier}.ts`, context); } catch { /* regular Node fallback */ }
    }
    return nextResolve(specifier, context);
  },
});
