import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const errors = [];

function readJson(relPath) {
  const fullPath = path.join(rootDir, relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`${relPath}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
    return null;
  }
}

function collectTsFiles(dirRel) {
  const start = path.join(rootDir, dirRel);
  if (!fs.existsSync(start)) return [];
  const results = [];
  const stack = [start];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") {
        continue;
      }
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        results.push(full);
      }
    }
  }
  return results.sort();
}

/**
 * Single-pass lexer that strips comments and string/template-text contents
 * without letting `//` inside URL strings swallow the rest of the line.
 */
function stripCommentsAndStrings(code) {
  const out = [];
  const len = code.length;
  let i = 0;
  let mode = "code"; // "code" | "line" | "block" | "single" | "double" | "template"
  const templateBraceStack = [];

  while (i < len) {
    const ch = code[i];
    const next = i + 1 < len ? code[i + 1] : "";

    if (mode === "code") {
      if (ch === "/" && next === "/") {
        mode = "line";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        mode = "block";
        i += 2;
        continue;
      }
      if (ch === "'") {
        mode = "single";
        out.push('""');
        i += 1;
        continue;
      }
      if (ch === '"') {
        mode = "double";
        out.push('""');
        i += 1;
        continue;
      }
      if (ch === "`") {
        mode = "template";
        out.push('""');
        i += 1;
        continue;
      }
      if (ch === "}" && templateBraceStack.length > 0) {
        const depth = templateBraceStack[templateBraceStack.length - 1] - 1;
        if (depth === 0) {
          templateBraceStack.pop();
          mode = "template";
          out.push(" ");
          i += 1;
          continue;
        }
        templateBraceStack[templateBraceStack.length - 1] = depth;
      } else if (ch === "{" && templateBraceStack.length > 0) {
        templateBraceStack[templateBraceStack.length - 1] += 1;
      }
      out.push(ch);
      i += 1;
    } else if (mode === "line") {
      if (ch === "\n") {
        out.push("\n");
        mode = "code";
      }
      i += 1;
    } else if (mode === "block") {
      if (ch === "*" && next === "/") {
        out.push(" ");
        mode = "code";
        i += 2;
      } else {
        if (ch === "\n") out.push("\n");
        i += 1;
      }
    } else if (mode === "single") {
      if (ch === "\\") {
        i += 2;
      } else if (ch === "'") {
        mode = "code";
        i += 1;
      } else {
        i += 1;
      }
    } else if (mode === "double") {
      if (ch === "\\") {
        i += 2;
      } else if (ch === '"') {
        mode = "code";
        i += 1;
      } else {
        i += 1;
      }
    } else if (mode === "template") {
      if (ch === "\\") {
        i += 2;
      } else if (ch === "$" && next === "{") {
        templateBraceStack.push(1);
        mode = "code";
        out.push(" ");
        i += 2;
      } else if (ch === "`") {
        mode = "code";
        i += 1;
      } else {
        if (ch === "\n") out.push("\n");
        i += 1;
      }
    }
  }

  return out.join("");
}

// 1. Validate JSON configs & strict TypeScript compiler flags
readJson("package.json");
readJson("vercel.json");
for (const pkgPath of [
  "packages/shared/package.json",
  "apps/oracle-resolver/package.json",
  "apps/web/package.json",
]) {
  const pkg = readJson(pkgPath);
  if (pkg && (!pkg.scripts || typeof pkg.scripts.lint !== "string")) {
    errors.push(`${pkgPath}: missing "scripts.lint"`);
  }
}

const requiredTrueFlags = [
  "strict",
  "noUnusedLocals",
  "noUnusedParameters",
  "noImplicitReturns",
  "noFallthroughCasesInSwitch",
];
const requiredFalseFlags = [
  "allowUnreachableCode",
  "allowUnusedLabels",
];
for (const tsconfigPath of [
  "packages/shared/tsconfig.json",
  "apps/oracle-resolver/tsconfig.json",
  "apps/web/tsconfig.json",
  "apps/web/tsconfig.node.json",
  "scripts/tsconfig.json",
]) {
  const cfg = readJson(tsconfigPath);
  const opts = cfg?.compilerOptions ?? {};
  for (const flag of requiredTrueFlags) {
    if (opts[flag] !== true) {
      errors.push(`${tsconfigPath}: compilerOptions.${flag} must be true`);
    }
  }
  for (const flag of requiredFalseFlags) {
    if (opts[flag] !== false) {
      errors.push(`${tsconfigPath}: compilerOptions.${flag} must be false`);
    }
  }
}

// 2. Scan TypeScript/TSX files for readability and hygiene issues
const scanTargets = [
  { files: collectTsFiles("packages/shared/src"), allowConsole: false },
  { files: collectTsFiles("apps/oracle-resolver/src"), allowConsole: true },
  { files: collectTsFiles("apps/oracle-resolver/tests"), allowConsole: true },
  {
    files: [
      ...collectTsFiles("apps/web/src"),
      path.join(rootDir, "apps/web/vite.config.ts"),
    ],
    allowConsole: false,
  },
  { files: collectTsFiles("scripts"), allowConsole: true },
];

for (const target of scanTargets) {
  for (const file of target.files) {
    if (!fs.existsSync(file)) continue;
    const rel = path.relative(rootDir, file).replace(/\\/g, "/");
    const raw = fs.readFileSync(file, "utf8");

    if (/@ts-ignore|@ts-nocheck/.test(raw)) {
      errors.push(`${rel}: contains @ts-ignore or @ts-nocheck`);
    }

    const stripped = stripCommentsAndStrings(raw);
    if (/\bdebugger\b/.test(stripped)) {
      errors.push(`${rel}: contains debugger statement`);
    }
    if (/\beval\s*\(|\bnew\s+Function\s*\(/.test(stripped)) {
      errors.push(`${rel}: contains dynamic eval/Function call`);
    }
    if (/:\s*any\b|\bas\s+any\b|<any>/.test(stripped)) {
      errors.push(`${rel}: contains explicit 'any' type usage`);
    }
    if (!target.allowConsole && /\bconsole\.(?:log|debug)\s*\(/.test(stripped)) {
      errors.push(`${rel}: contains console.log/debug in browser/shared code`);
    }
  }
}

if (errors.length > 0) {
  console.error("[lint-hygiene] Failed with issues:");
  for (const e of errors) {
    console.error(`  - ${e}`);
  }
  process.exit(1);
}

console.log("[lint-hygiene] All strict TypeScript flags and workspace hygiene checks passed.");
