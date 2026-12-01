import { expect, test } from "bun:test";
import { parse } from "yaml";
import { GET } from "../pages/openapi/openapi.yaml";
import { currentOpenApiDocument } from "./openapiVersions";

test("serves the current OpenAPI document as equivalent YAML", async () => {
  const response = GET();
  const content = await response.text();

  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("application/yaml");
  expect(parse(content)).toStrictEqual(currentOpenApiDocument);
  expect(parse(content, { version: "1.1" })).toStrictEqual(
    currentOpenApiDocument,
  );
});
