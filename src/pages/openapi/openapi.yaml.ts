import { stringify } from "yaml";
import { currentOpenApiDocument } from "../../lib/openapiVersions";

export function GET() {
  // Keep date-like version strings as strings in YAML 1.1 parsers, too.
  return new Response(
    stringify(currentOpenApiDocument, { compat: "yaml-1.1" }),
    { headers: { "Content-Type": "application/yaml" } },
  );
}
