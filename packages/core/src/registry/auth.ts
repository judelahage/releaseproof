import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DEFAULT_REGISTRY, normalizeRegistry } from "./client.js";

/** Environment variables a token is read from, in this order. */
const ENV_TOKEN_NAMES = ["NPM_TOKEN", "NODE_AUTH_TOKEN"] as const;

/** The key npm uses for per-registry config, e.g. `//registry.npmjs.org/`. */
export function registryKey(registry: string | undefined): string {
  const url = new URL(normalizeRegistry(registry));
  return `//${url.host}${url.pathname}`;
}

function unquote(value: string): string {
  const first = value[0];
  if ((first === '"' || first === "'") && value.endsWith(first) && value.length >= 2) {
    return value.slice(1, -1);
  }
  return value;
}

/**
 * Finds the `//host/path:_authToken=…` line for the registry in .npmrc text. `${VAR}` is
 * expanded from the environment, as npm does. An exact registry path wins over the host root.
 */
export function parseNpmrcToken(
  contents: string,
  registry: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const exactKey = `${registryKey(registry)}:_authToken`;
  const rootKey = `//${new URL(normalizeRegistry(registry)).host}/:_authToken`;
  let exact: string | undefined;
  let root: string | undefined;
  for (const raw of contents.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) {
      continue;
    }
    const key = line.slice(0, eq).trim();
    if (key !== exactKey && key !== rootKey) {
      continue;
    }
    const value = unquote(line.slice(eq + 1).trim()).replace(
      /\$\{([^}]+)\}/g,
      (_, name: string) => env[name] ?? "",
    );
    if (value === "") {
      continue;
    }
    if (key === exactKey) {
      exact = value;
    } else {
      root = value;
    }
  }
  return exact ?? root;
}

export interface ResolveTokenOptions {
  /** A token given explicitly (CLI flag). Always wins. */
  explicit?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  /** .npmrc files to consult, first match wins. Defaults to project then user config. */
  npmrcPaths?: string[] | undefined;
  /** Injectable file reader, for tests. Returns undefined when the file cannot be read. */
  readFile?: ((file: string) => string | undefined) | undefined;
}

export function defaultNpmrcPaths(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): string[] {
  return [path.join(cwd, ".npmrc"), env.NPM_CONFIG_USERCONFIG ?? path.join(homedir(), ".npmrc")];
}

function readFileOrUndefined(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Whether tokens from the environment go to this registry. `NPM_TOKEN` and `NODE_AUTH_TOKEN`
 * name no registry, so they are taken for tokens of the public npm registry and are sent
 * nowhere else: the publish token of a CI job must not reach whatever `--registry` names
 * (issue #81).
 */
function takesEnvTokens(registry: string | undefined): boolean {
  return normalizeRegistry(registry) === DEFAULT_REGISTRY;
}

/**
 * What to tell a user whose environment token was not sent to this registry: where such
 * tokens do go, and the two ways to give this registry one. It asks whether the token is
 * meant for this registry, so that nobody adds an npm publish token to a mirror's .npmrc line
 * just to make an error go away. Names the variable, never its value. Undefined when the
 * registry takes environment tokens or none is set.
 */
export function withheldTokenHint(
  registry: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (takesEnvTokens(registry)) {
    return undefined;
  }
  const name = ENV_TOKEN_NAMES.find((candidate) => env[candidate]);
  if (!name) {
    return undefined;
  }
  return `${name} is set but was not sent: environment tokens only go to ${DEFAULT_REGISTRY}. If the token is meant for this registry, pass --token or add ${registryKey(registry)}:_authToken=\${${name}} to .npmrc`;
}

/**
 * Resolves the registry token in this order: the explicit value; for the public npm registry
 * only, `NPM_TOKEN` then `NODE_AUTH_TOKEN`; then the `.npmrc` line for the registry's host
 * (what `npm login` and actions/setup-node write). Returns undefined when there is none.
 */
export function resolveToken(
  registry: string | undefined,
  options: ResolveTokenOptions = {},
): string | undefined {
  if (options.explicit) {
    return options.explicit;
  }
  const env = options.env ?? process.env;
  if (takesEnvTokens(registry)) {
    for (const name of ENV_TOKEN_NAMES) {
      const token = env[name];
      if (token) {
        return token;
      }
    }
  }
  const read = options.readFile ?? readFileOrUndefined;
  for (const file of options.npmrcPaths ?? defaultNpmrcPaths(env)) {
    const contents = read(file);
    if (contents === undefined) {
      continue;
    }
    const token = parseNpmrcToken(contents, registry, env);
    if (token) {
      return token;
    }
  }
  return undefined;
}
