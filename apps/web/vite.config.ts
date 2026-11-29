import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function manualChunks(id: string): string | undefined {
  const normalized = id.replace(/\\/g, "/");
  if (!normalized.includes("/node_modules/")) {
    return undefined;
  }
  if (
    normalized.includes("/node_modules/react/") ||
    normalized.includes("/node_modules/react-dom/") ||
    normalized.includes("/node_modules/scheduler/") ||
    normalized.includes("/node_modules/lucide-react/")
  ) {
    return "vendor-react";
  }
  if (normalized.includes("/node_modules/@solana/wallet-adapter-")) {
    return "vendor-wallet-adapter";
  }
  if (
    normalized.includes("/node_modules/@anchor-lang/") ||
    normalized.includes("/node_modules/@pm-amm/sdk/") ||
    normalized.includes("/node_modules/pako/")
  ) {
    return "vendor-anchor";
  }
  if (
    normalized.includes("/node_modules/buffer/") ||
    normalized.includes("/node_modules/base64-js/") ||
    normalized.includes("/node_modules/ieee754/")
  ) {
    return "vendor-buffer";
  }
  if (
    normalized.includes("/node_modules/@solana/web3.js/") ||
    normalized.includes("/node_modules/@solana/spl-token/") ||
    normalized.includes("/node_modules/@solana/buffer-layout/") ||
    normalized.includes("/node_modules/@solana/codecs") ||
    normalized.includes("/node_modules/@noble/") ||
    normalized.includes("/node_modules/rpc-websockets/") ||
    normalized.includes("/node_modules/jayson/") ||
    normalized.includes("/node_modules/superstruct/") ||
    normalized.includes("/node_modules/bs58/") ||
    normalized.includes("/node_modules/borsh/") ||
    normalized.includes("/node_modules/bn.js/") ||
    normalized.includes("/node_modules/tweetnacl/")
  ) {
    return "vendor-solana";
  }
  return undefined;
}

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@predict-pulse/shared": path.resolve(
        __dirname,
        "../../packages/shared/src/index.ts",
      ),
    },
  },
  define: {
    global: "globalThis",
  },
  optimizeDeps: {
    include: ["buffer", "bs58", "@solana/web3.js", "@anchor-lang/core", "@pm-amm/sdk"],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
});
