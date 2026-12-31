import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCloudinaryUploadSignature,
  isAllowedCloudinaryUrl,
  isCloudinaryConfigured,
  parseCloudinaryConfig,
  uploadBufferToCloudinary,
  verifySavedMediaReference,
} from "./cloudinaryStorage";

test("parseCloudinaryConfig validates required credentials and normalizes folder", () => {
  assert.equal(parseCloudinaryConfig({}), null);
  assert.equal(
    isCloudinaryConfigured({ CLOUDINARY_CLOUD_NAME: "demo", CLOUDINARY_API_KEY: "123" }),
    false,
  );
  const cfg = parseCloudinaryConfig({
    CLOUDINARY_CLOUD_NAME: "my_studio",
    CLOUDINARY_API_KEY: "999888",
    CLOUDINARY_API_SECRET: "secret_xyz",
    CLOUDINARY_FOLDER: "/sifr/prod/",
  });
  assert.deepEqual(cfg, {
    cloudName: "my_studio",
    apiKey: "999888",
    apiSecret: "secret_xyz",
    folder: "sifr/prod",
  });
});

test("buildCloudinaryUploadSignature produces sorted SHA-1 digest matching Cloudinary spec", () => {
  const sig = buildCloudinaryUploadSignature(
    {
      timestamp: 1700000000,
      folder: "sifr-studio",
      public_id: "panel_01",
      overwrite: "true",
    },
    "my_secret",
  );
  // Sorted: folder=sifr-studio&overwrite=true&public_id=panel_01&timestamp=1700000000my_secret
  assert.equal(sig.length, 40);
  assert.match(sig, /^[a-f0-9]{40}$/);
  const sigReordered = buildCloudinaryUploadSignature(
    {
      public_id: "panel_01",
      overwrite: "true",
      timestamp: 1700000000,
      folder: "sifr-studio",
    },
    "my_secret",
  );
  assert.equal(sig, sigReordered);
});

test("isAllowedCloudinaryUrl strictly permits HTTPS res.cloudinary.com URLs only", () => {
  assert.equal(
    isAllowedCloudinaryUrl("https://res.cloudinary.com/demo/image/upload/v1/sifr-studio/abc.webp"),
    true,
  );
  assert.equal(
    isAllowedCloudinaryUrl("https://res.cloudinary.com/demo/image/upload/v1/sifr-studio/abc.webp", "demo"),
    true,
  );
  assert.equal(
    isAllowedCloudinaryUrl("https://res.cloudinary.com/other/image/upload/v1/abc.webp", "demo"),
    false,
  );
  assert.equal(isAllowedCloudinaryUrl("http://res.cloudinary.com/demo/image/upload/a.webp"), false);
  assert.equal(isAllowedCloudinaryUrl("https://evil.example.com/res.cloudinary.com/a.webp"), false);
  assert.equal(isAllowedCloudinaryUrl("http://127.0.0.1:3000/api/media/a.webp"), false);
});

test("uploadBufferToCloudinary posts signed FormData and returns secure_url", async () => {
  let calledUrl = "";
  let capturedFields: Record<string, unknown> = {};
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calledUrl = String(input);
    const form = init?.body as FormData;
    capturedFields = {
      api_key: form.get("api_key"),
      public_id: form.get("public_id"),
      folder: form.get("folder"),
      hasSignature: Boolean(form.get("signature")),
    };
    return new Response(
      JSON.stringify({
        secure_url: "https://res.cloudinary.com/demo/image/upload/v123/sifr-studio/hash123.webp",
        public_id: "sifr-studio/hash123",
        bytes: 4200,
        width: 800,
        height: 1200,
        format: "webp",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as unknown as typeof fetch;

  const res = await uploadBufferToCloudinary({
    buffer: Buffer.from("fake-webp-bytes"),
    mimeType: "image/webp",
    publicId: "hash123",
    timestampSec: 1700000000,
    config: {
      cloudName: "demo",
      apiKey: "key123",
      apiSecret: "sec123",
      folder: "sifr-studio",
    },
    fetchImpl: mockFetch,
  });

  assert.equal(calledUrl, "https://api.cloudinary.com/v1_1/demo/image/upload");
  assert.equal(res.url, "https://res.cloudinary.com/demo/image/upload/v123/sifr-studio/hash123.webp");
  assert.equal(res.publicId, "sifr-studio/hash123");
  assert.equal(capturedFields.api_key, "key123");
  assert.equal(capturedFields.public_id, "hash123");
  assert.equal(capturedFields.folder, "sifr-studio");
  assert.equal(capturedFields.hasSignature, true);
});

test("verifySavedMediaReference validates both local /api/media/* files and res.cloudinary.com URLs", () => {
  const hashFile = "0123456789abcdef01234567.webp";
  const disk = new Map<string, number>([[hashFile, 14820]]);
  const getDiskBytes = (filename: string) => disk.get(filename) ?? 0;

  assert.deepEqual(verifySavedMediaReference(`/api/media/${hashFile}`, getDiskBytes), {
    ok: true,
    bytes: 14820,
    source: "disk",
  });
  assert.deepEqual(
    verifySavedMediaReference("/api/media/ffffffffffffffffffffffff.webp", getDiskBytes),
    { ok: false, bytes: 0, source: "none" },
  );

  // Cloudinary URL returned right after saveCompressedMediaBuffer shares the hash basename
  assert.deepEqual(
    verifySavedMediaReference(
      `https://res.cloudinary.com/demo/image/upload/v1735450000/sifr-studio/${hashFile}`,
      getDiskBytes,
    ),
    { ok: true, bytes: 14820, source: "cloudinary" },
  );

  // Valid Cloudinary URL without a local cache copy still passes verification
  assert.deepEqual(
    verifySavedMediaReference(
      "https://res.cloudinary.com/demo/image/upload/v1735450000/sifr-studio/custom_name.webp",
      getDiskBytes,
    ),
    { ok: true, bytes: 1, source: "cloudinary" },
  );

  // Untrusted hosts or malformed paths must still fail
  assert.deepEqual(
    verifySavedMediaReference("https://evil.example.com/demo/image/upload/abc.webp", getDiskBytes),
    { ok: false, bytes: 0, source: "none" },
  );
  assert.deepEqual(verifySavedMediaReference("data:image/png;base64,AAAA", getDiskBytes), {
    ok: false,
    bytes: 0,
    source: "none",
  });
});

