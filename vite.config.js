import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import autoprefixer from 'autoprefixer';
import wewebCssLayerPlugin from './weweb-postcss-layer-plugin.cjs';
import path from 'path';
import fs from 'fs';
import { parseEnv } from 'node:util';
import handlebars from 'handlebars';
import { createSsrPageComponentLoadersPlugin } from './vitePlugins/ssrPageComponentLoaders.ts';
import { createInlineStyleMinifyFallbackPlugin } from './vitePlugins/inlineStyleMinifyFallback.ts';

const pages = {"8f5d98a0-61ef-4e2a-b562-4faf743865e3-en":{"outputDir":"./404","lang":"en","title":"Overview | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Overview | BizConvert"},{"itemprop":"name","content":"Overview | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Overview | BizConvert"},{"property":"og:title","content":"Overview | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/404/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/404/"}]},"fc58c87a-15ee-41d3-bb99-daa8e8839aee-en":{"outputDir":"./login","lang":"en","title":"Sign In | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Sign In | BizConvert"},{"itemprop":"name","content":"Sign In | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Sign In | BizConvert"},{"property":"og:title","content":"Sign In | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/login/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/login/"}]},"c68fb136-e650-43f3-b07d-0975109ea670-en":{"outputDir":"./forgot-password","lang":"en","title":"Reset Password | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Reset Password | BizConvert"},{"itemprop":"name","content":"Reset Password | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Reset Password | BizConvert"},{"property":"og:title","content":"Reset Password | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/forgot-password/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/forgot-password/"}]},"c4c6c3b0-e144-43ea-976a-887420bc5474-en":{"outputDir":"./signup","lang":"en","title":"Overview | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Overview | BizConvert"},{"itemprop":"name","content":"Overview | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Overview | BizConvert"},{"property":"og:title","content":"Overview | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/signup/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/signup/"}]},"2950ec52-d953-46df-bb80-ca3184b8cd96-en":{"outputDir":"./","lang":"en","title":"Overview | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Overview | BizConvert"},{"itemprop":"name","content":"Overview | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Overview | BizConvert"},{"property":"og:title","content":"Overview | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/"}]},"90fef7d2-d089-4139-b6fc-356c9f544ef1-en":{"outputDir":"./enquiries","lang":"en","title":"Enquiries | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Enquiries | BizConvert"},{"itemprop":"name","content":"Enquiries | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Enquiries | BizConvert"},{"property":"og:title","content":"Enquiries | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/enquiries/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/enquiries/"}]},"53f9ebaa-e8d6-4944-8baa-b8c0278a8c6d-en":{"outputDir":"./appointments","lang":"en","title":"Appointments | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Appointments | BizConvert"},{"itemprop":"name","content":"Appointments | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Appointments | BizConvert"},{"property":"og:title","content":"Appointments | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/appointments/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/appointments/"}]},"daec11fd-c182-4eb8-9c57-00a7bea43bcd-en":{"outputDir":"./calls","lang":"en","title":"Calls | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Calls | BizConvert"},{"itemprop":"name","content":"Calls | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Calls | BizConvert"},{"property":"og:title","content":"Calls | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/calls/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/calls/"}]},"6936171a-f326-4ada-a08a-95076f128959-en":{"outputDir":"./jobs","lang":"en","title":"Jobs | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Jobs | BizConvert"},{"itemprop":"name","content":"Jobs | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Jobs | BizConvert"},{"property":"og:title","content":"Jobs | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/jobs/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/jobs/"}]},"ef2d0a6d-100c-451f-9337-697c8ab8189d-en":{"outputDir":"./customers","lang":"en","title":"Customers | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Customers | BizConvert"},{"itemprop":"name","content":"Customers | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Customers | BizConvert"},{"property":"og:title","content":"Customers | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/customers/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/customers/"}]},"76419c2a-f2bb-4b2f-9c5d-a16b10e3517e-en":{"outputDir":"./technicians","lang":"en","title":"Technicians | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Technicians | BizConvert"},{"itemprop":"name","content":"Technicians | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Technicians | BizConvert"},{"property":"og:title","content":"Technicians | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/technicians/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/technicians/"}]},"2ad58417-befb-4139-acbf-f9f6a172a60e-en":{"outputDir":"./settings","lang":"en","title":"Settings | BizConvert","cacheVersion":"6","meta":[{"name":"title","content":"Settings | BizConvert"},{"itemprop":"name","content":"Settings | BizConvert"},{"name":"twitter:card","content":"summary"},{"name":"twitter:title","content":"Settings | BizConvert"},{"property":"og:title","content":"Settings | BizConvert"},{"property":"og:site_name","content":"Overview | BizConvert"},{"property":"og:type","content":"website"},{"name":"robots","content":"index, follow"}],"scripts":{"head":"\n","body":"\n"},"baseTag":{"href":"/","target":"_self"},"alternateLinks":[{"rel":"alternate","hreflang":"x-default","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/settings/"},{"rel":"alternate","hreflang":"en","href":"https://c1d630aa-e547-4e8e-9578-100a2b1b8445.weweb-preview.io/settings/"}]}};

function generatePageHtmlFiles() {
    const template = fs.readFileSync(path.resolve(__dirname, 'template.html'), 'utf-8');
    const compiledTemplate = handlebars.compile(template);

    for (const pageConfig of Object.values(pages)) {
        const html = compiledTemplate({
            title: pageConfig.title,
            lang: pageConfig.lang,
            meta: pageConfig.meta,
            structuredData: pageConfig.structuredData || null,
            scripts: {
                head: pageConfig.scripts.head,
                body: pageConfig.scripts.body,
            },
            alternateLinks: pageConfig.alternateLinks,
            cacheVersion: pageConfig.cacheVersion,
            baseTag: pageConfig.baseTag,
            encodedAssetBase: encodeURIComponent("/"),
        });

        if (!fs.existsSync(pageConfig.outputDir)) {
            fs.mkdirSync(pageConfig.outputDir, { recursive: true });
        }
        fs.writeFileSync(`${pageConfig.outputDir}/index.html`, html);
    }
}

const clientInputs = {};
for (const pageName in pages) {
    clientInputs[pageName] = path.resolve(__dirname, pages[pageName].outputDir, 'index.html');
}

function getFrontEnvironmentValues(root, mode) {
    const filePath = path.resolve(root, `.env.${mode}`);
    if (!fs.existsSync(filePath)) {
        return {};
    }

    return Object.fromEntries(
        Object.entries(parseEnv(fs.readFileSync(filePath, 'utf8'))).filter(([key]) => !key.startsWith('VITE_'))
    );
}

const onwarn = (entry, next) => {
    if (entry.loc?.file && /js$/.test(entry.loc.file) && /Use of eval in/.test(entry.message)) return;
    if (/Use of direct `eval`/.test(entry.message)) return;
    return next(entry);
};

export default defineConfig(({ mode, isSsrBuild }) => {
    if (!isSsrBuild) {
        generatePageHtmlFiles();
    }

    const build = {
        chunkSizeWarningLimit: 10000,
        ...(!isSsrBuild ? { manifest: '.ww-client-manifest.json' } : {}),
        rolldownOptions: {
            ...(!isSsrBuild ? { input: clientInputs } : {}),
            onwarn,
        },
    };

    if (isSsrBuild) {
        build.outDir = 'dist-ssr';
    }

    return {
        plugins: [createSsrPageComponentLoadersPlugin(), vue(), createInlineStyleMinifyFallbackPlugin()],
        base: "/",
        define: {
            global: 'globalThis',
            __VUE_PROD_DEVTOOLS__: mode === 'development',
            __VUE_PROD_HYDRATION_MISMATCH_DETAILS__:
                mode === 'development' || !!process.env.WW_BACK_URL?.includes('weweb-preprod.io'),
            __WW_FRONT_ENV_VARIABLES__: JSON.stringify({
                staging: getFrontEnvironmentValues(__dirname, 'staging'),
                production: getFrontEnvironmentValues(__dirname, 'production'),
            }),
        },
        resolve: {
            alias: {
                '@': path.resolve(__dirname, './src'),
            },
        },
        css: {
            preprocessorOptions: {
                scss: {
                    api: 'modern-compiler',
                },
            },
            postcss: {
                plugins: [wewebCssLayerPlugin({ include: [/[/\\]src[/\\]extensions[/\\]/, /[/\\]node_modules[/\\]/] }), autoprefixer],
            },
        },
        ssr: {
            noExternal: true,
        },
        server: {
            port: 8080,
        },
        build,
    };
});
