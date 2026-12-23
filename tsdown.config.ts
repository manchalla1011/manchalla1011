import { defineConfig } from 'tsdown';

export default defineConfig({
    outDir: 'dist',
    format: 'esm',
    platform: 'node',
    target: 'node24',
    fixedExtension: true,
    clean: true,
    minify: true,
    sourcemap: false,
    deps: {
        alwaysBundle: [/.*/],
        onlyBundle: false,
        // Optional peers loaded only when installed: Resend's for React email inputs, which our action does not expose,
        // and better-auth's for tracing, which falls back to a no-op without it.
        onlyImport: ['@react-email/render', '@opentelemetry/api'],
    },
    outputOptions: output => ({
        ...output,
        codeSplitting: true,
    }),
});
