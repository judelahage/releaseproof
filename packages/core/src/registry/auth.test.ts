import { describe, expect, it } from "vitest";
import { ToolError } from "../errors.js";
import { parseNpmrcToken, registryKey, resolveToken, withheldTokenHint } from "./auth.js";

const REGISTRY = "https://registry.npmjs.org/";

describe("registryKey", () => {
  it("uses npm's //host/path/ form", () => {
    expect(registryKey(undefined)).toBe("//registry.npmjs.org/");
    expect(registryKey("https://npm.example.com/npm")).toBe("//npm.example.com/npm/");
  });
});

describe("parseNpmrcToken", () => {
  it("finds the token for the registry", () => {
    const npmrc = [
      "registry=https://registry.npmjs.org/",
      "//registry.npmjs.org/:_authToken=abc123",
    ].join("\n");
    expect(parseNpmrcToken(npmrc, REGISTRY, {})).toBe("abc123");
  });

  it("expands env placeholders like npm does and strips quotes", () => {
    const npmrc = `//registry.npmjs.org/:_authToken="\${NPM_TOKEN}"`;
    expect(parseNpmrcToken(npmrc, REGISTRY, { NPM_TOKEN: "from-env" })).toBe("from-env");
    expect(parseNpmrcToken(npmrc, REGISTRY, {})).toBeUndefined();
  });

  it("ignores comments, blank lines and other registries", () => {
    const npmrc = [
      "# comment",
      "; another comment",
      "",
      "//npm.pkg.github.com/:_authToken=gh-token",
      "always-auth=true",
    ].join("\r\n");
    expect(parseNpmrcToken(npmrc, REGISTRY, {})).toBeUndefined();
  });

  it("prefers the exact registry path over the host root", () => {
    const npmrc = [
      "//npm.example.com/:_authToken=root-token",
      "//npm.example.com/npm/:_authToken=exact-token",
    ].join("\n");
    expect(parseNpmrcToken(npmrc, "https://npm.example.com/npm/", {})).toBe("exact-token");
    expect(parseNpmrcToken(npmrc, "https://npm.example.com/other/", {})).toBe("root-token");
  });
});

describe("resolveToken", () => {
  const files: Record<string, string> = {
    "/project/.npmrc": "//registry.npmjs.org/:_authToken=project-token",
    "/home/.npmrc": "//registry.npmjs.org/:_authToken=user-token",
  };
  const readFile = (file: string) => files[file];
  const npmrcPaths = ["/project/.npmrc", "/home/.npmrc"];

  it("prefers an explicit token over everything", () => {
    expect(
      resolveToken(REGISTRY, { explicit: "flag", env: { NPM_TOKEN: "env" }, npmrcPaths, readFile }),
    ).toBe("flag");
  });

  it("prefers NPM_TOKEN, then NODE_AUTH_TOKEN, over .npmrc", () => {
    expect(
      resolveToken(REGISTRY, {
        env: { NPM_TOKEN: "a", NODE_AUTH_TOKEN: "b" },
        npmrcPaths,
        readFile,
      }),
    ).toBe("a");
    expect(resolveToken(REGISTRY, { env: { NODE_AUTH_TOKEN: "b" }, npmrcPaths, readFile })).toBe(
      "b",
    );
  });

  it("reads .npmrc files in order, skipping unreadable ones", () => {
    expect(resolveToken(REGISTRY, { env: {}, npmrcPaths, readFile })).toBe("project-token");
    expect(
      resolveToken(REGISTRY, {
        env: {},
        npmrcPaths: ["/missing/.npmrc", "/home/.npmrc"],
        readFile,
      }),
    ).toBe("user-token");
  });

  it("returns undefined when there is no token anywhere", () => {
    expect(resolveToken(REGISTRY, { env: {}, npmrcPaths: [], readFile })).toBeUndefined();
  });

  describe("with another registry (issue #81)", () => {
    const OTHER = "https://npm.example.com/npm/";
    const env = { NPM_TOKEN: "npm-publish-token", NODE_AUTH_TOKEN: "setup-node-token" };

    it("does not hand out NPM_TOKEN or NODE_AUTH_TOKEN", () => {
      expect(resolveToken(OTHER, { env, npmrcPaths, readFile })).toBeUndefined();
      expect(
        resolveToken(OTHER, { env: { NODE_AUTH_TOKEN: "b" }, npmrcPaths: [], readFile }),
      ).toBeUndefined();
    });

    it("still uses an explicit token", () => {
      expect(resolveToken(OTHER, { explicit: "flag", env, npmrcPaths, readFile })).toBe("flag");
    });

    it("uses the .npmrc line for that registry, also when it names an environment variable", () => {
      const lines: Record<string, string> = {
        "/a/.npmrc": "//npm.example.com/npm/:_authToken=private-token",
        "/b/.npmrc": `//npm.example.com/:_authToken=\${NPM_TOKEN}`,
        "/c/.npmrc": `//npm.example.com/npm/:_authToken=\${NODE_AUTH_TOKEN}`,
      };
      const read = (file: string) => lines[file];
      expect(resolveToken(OTHER, { env, npmrcPaths: ["/a/.npmrc"], readFile: read })).toBe(
        "private-token",
      );
      expect(resolveToken(OTHER, { env, npmrcPaths: ["/b/.npmrc"], readFile: read })).toBe(
        "npm-publish-token",
      );
      expect(resolveToken(OTHER, { env, npmrcPaths: ["/c/.npmrc"], readFile: read })).toBe(
        "setup-node-token",
      );
    });

    it("does not use an .npmrc line of the public registry or of another host", () => {
      const read = () =>
        ["//registry.npmjs.org/:_authToken=npmjs", "//other.example.com/:_authToken=other"].join(
          "\n",
        );
      expect(
        resolveToken(OTHER, { env, npmrcPaths: ["/x/.npmrc"], readFile: read }),
      ).toBeUndefined();
    });

    it.each([
      ["plain HTTP", "http://registry.npmjs.org/"],
      ["another port", "https://registry.npmjs.org:8443/"],
      ["a path on the same host", "https://registry.npmjs.org/proxy/"],
      ["the public registry's name as a subdomain", "https://registry.npmjs.org.evil.example/"],
      ["the public registry's name as a path", "https://evil.example/registry.npmjs.org/"],
      ["the same host with a trailing dot", "https://registry.npmjs.org./"],
      ["a mirror of the public registry", "https://registry.yarnpkg.com/"],
      ["a loopback registry", "http://localhost:4873/"],
    ])("treats %s as another registry", (_, registry) => {
      expect(resolveToken(registry, { env, npmrcPaths: [], readFile })).toBeUndefined();
    });

    it("refuses a URL that hides its host behind a user name instead of resolving a token", () => {
      expect(() =>
        resolveToken("https://registry.npmjs.org@evil.example/", { env, npmrcPaths: [], readFile }),
      ).toThrow(ToolError);
    });
  });

  it.each([
    ["no registry given", undefined],
    ["no trailing slash", "https://registry.npmjs.org"],
    ["the default port spelled out", "https://registry.npmjs.org:443/"],
    ["upper case", "HTTPS://REGISTRY.NPMJS.ORG/"],
    ["a query and a fragment", "https://registry.npmjs.org/?x=1#y"],
  ])("takes %s for the public registry and uses NPM_TOKEN", (_, registry) => {
    expect(resolveToken(registry, { env: { NPM_TOKEN: "a" }, npmrcPaths: [], readFile })).toBe("a");
  });
});

describe("withheldTokenHint", () => {
  const OTHER = "https://npm.example.com/npm";

  it("says nothing for the public registry or without an environment token", () => {
    expect(withheldTokenHint(REGISTRY, { NPM_TOKEN: "a", NODE_AUTH_TOKEN: "b" })).toBeUndefined();
    expect(withheldTokenHint(undefined, { NPM_TOKEN: "a" })).toBeUndefined();
    expect(withheldTokenHint(OTHER, {})).toBeUndefined();
    expect(withheldTokenHint(OTHER, { NPM_TOKEN: "", NODE_AUTH_TOKEN: "" })).toBeUndefined();
  });

  it("names the variable that was held back and the .npmrc line that would send it", () => {
    expect(withheldTokenHint(OTHER, { NPM_TOKEN: "a", NODE_AUTH_TOKEN: "b" })).toBe(
      `NPM_TOKEN is set but was not sent: environment tokens only go to https://registry.npmjs.org/. If the token is meant for this registry, pass --token or add //npm.example.com/npm/:_authToken=\${NPM_TOKEN} to .npmrc`,
    );
    expect(withheldTokenHint(OTHER, { NODE_AUTH_TOKEN: "b" })).toContain(
      `add //npm.example.com/npm/:_authToken=\${NODE_AUTH_TOKEN} to .npmrc`,
    );
  });

  it("never contains the token itself", () => {
    const hint = withheldTokenHint(OTHER, {
      NPM_TOKEN: "npm_s3cr3t",
      NODE_AUTH_TOKEN: "gh_s3cr3t",
    });
    expect(hint).not.toContain("npm_s3cr3t");
    expect(hint).not.toContain("gh_s3cr3t");
  });
});
