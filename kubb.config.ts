import { defineConfig } from "@kubb/core";
import { isKeyword, pluginOas, type Schema } from "@kubb/plugin-oas";
import { pluginZod } from "@kubb/plugin-zod";

function preserveReferenceFields(node: Schema): Schema {
  return isKeyword(node, "ref")
    ? { keyword: "and", args: [node, { keyword: "unknown" }] }
    : node;
}

// JSON Schema `default` does not make a `required` property optional, whereas
// Zod's `.default(...)` turns the input field optional and fabricates defaults.
// Strip `default` from required object properties so generated Zod schemas
// enforce presence of required discriminator fields on the wire.
function stripRequiredDefaults(node: Schema): Schema {
  if (isKeyword(node, "object") && node.args?.properties) {
    const properties = Object.fromEntries(
      Object.entries(node.args.properties).map(([key, propSchemas]) => {
        const isOptional = propSchemas.some(
          (item) => isKeyword(item, "optional") || isKeyword(item, "nullish"),
        );
        const next = isOptional
          ? propSchemas
          : propSchemas.filter((item) => !isKeyword(item, "default"));
        return [key, next.map(stripRequiredDefaults)];
      }),
    );
    return {
      ...node,
      args: {
        ...node.args,
        properties,
      },
    };
  }
  if (isKeyword(node, "and") || isKeyword(node, "union")) {
    return {
      ...node,
      args: node.args.map(stripRequiredDefaults),
    };
  }
  if (isKeyword(node, "array") && node.args?.items) {
    return {
      ...node,
      args: {
        ...node.args,
        items: node.args.items.map(stripRequiredDefaults),
      },
    };
  }
  return node;
}

export default defineConfig({
  root: ".",
  input: {
    path: "./public/openapi/openapi.json",
  },
  output: {
    path: "./src/generated/kubb",
    clean: true,
  },
  plugins: [
    pluginOas({
      generators: [],
      discriminator: "inherit",
    }),
    pluginZod({
      output: {
        path: "./zod",
      },
      transformers: {
        // Kubb's old allOf wrappers preserved input fields. Keep that behavior for
        // documented property refs, without changing array refs or component roots.
        // Intersect with unknown to keep the referenced type's inference.
        schema({ schema, parentName }, defaults) {
          const normalized = defaults.map(stripRequiredDefaults);
          if (!schema?.description || parentName === null) return normalized;
          if ("$ref" in schema) return normalized.map(preserveReferenceFields);
          if (
            schema.anyOf?.length === 2 &&
            schema.anyOf.some((branch) => "$ref" in branch) &&
            schema.anyOf.some((branch) => branch.type === "null")
          ) {
            return normalized.map((node) =>
              isKeyword(node, "union")
                ? { ...node, args: node.args.map(preserveReferenceFields) }
                : node,
            );
          }
          return normalized;
        },
      },
    }),
  ],
});
