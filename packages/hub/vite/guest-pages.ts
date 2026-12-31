import { dirname, resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer, type Plugin } from "vite";

// Render the existing provider-free controls once per variant. Templates are
// inert until the browser has checked session evidence and the chosen locale.
export function guestPages(): Plugin {
  return {
    name: "hub-guest-pages",
    apply: "build",
    async transformIndexHtml(_html, { filename }) {
      const root = dirname(filename);
      const server = await createServer({
        root,
        configFile: false,
        envDir: false,
        server: { middlewareMode: true, hmr: false, watch: null },
        optimizeDeps: { noDiscovery: true },
        resolve: { alias: { "@": resolve(root, "src") } },
        ssr: { noExternal: [/^@green-goods\/shared/] },
        oxc: { jsx: { runtime: "automatic" } },
      });
      try {
        const { BootConnect, BootShell } = await server.ssrLoadModule("/src/components/Boot/BootSurface.tsx");
        const { BOOT_COPY } = await server.ssrLoadModule("/src/components/Boot/bootCopy.ts");
        const pages = [];
        for (const locale of Object.keys(BOOT_COPY)) {
          pages.push({
            tag: "template",
            attrs: { id: `opening-${locale}` },
            children: renderToStaticMarkup(createElement(BootShell, { locale })),
            injectTo: "body" as const,
          });
          for (const method of ["wallet", "otherWays"]) {
            const markup = renderToStaticMarkup(createElement(BootConnect, {
              locale,
              onOtherWays: method === "otherWays" ? () => {} : undefined,
            }));
            // React may hoist an image preload; index.html already owns it.
            pages.push({
              tag: "template",
              attrs: { id: `guest-${locale}-${method}` },
              children: markup.replace(/^<link [^>]*>/u, ""),
              injectTo: "body" as const,
            });
          }
        }
        return pages;
      } finally {
        await server.close();
      }
    }
  };
}
