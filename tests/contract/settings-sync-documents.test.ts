import { describe, expect, it } from "vite-plus/test";
import {
  parseSettingsSyncDocument,
  readSettingsSyncEnvironments,
  removeSettingsSyncEnvironmentEntry,
  removeSettingsSyncEnvironmentValues,
} from "@beutl/core";

const STUDIO = "5b0d5c1e-6f0a-4a57-9a51-0a4a3f6f1c01";
const LAPTOP = "c2a1c7de-0f1b-4f0e-8a44-3d5b8f2e9b02";

// Parsed from text, as a stored document is: a member named like an
// Object.prototype property is then an own property.
function parsed(text: string) {
  return JSON.parse(text) as Record<string, unknown>;
}

describe("settings sync document format", () => {
  it.each([
    ["schema 1", '{"schema":1,"environments":{}}'],
    ["no schema number", '{"environments":{}}'],
    ["a null schema", '{"schema":null}'],
    ["an older schema", '{"schema":0}'],
  ])("reads a document with %s", (_, text) => {
    expect(parseSettingsSyncDocument(text)).toEqual(JSON.parse(text));
  });

  it.each([
    ["a higher schema", '{"schema":2,"environments":{}}'],
    ["a fractional higher schema", '{"schema":1.5}'],
    ["a schema that is not a number", '{"schema":"1"}'],
    ["an array", "[]"],
    ["a string", '"environments"'],
    ["null", "null"],
    ["text that is not JSON", "{"],
  ])("does not read %s", (_, text) => {
    expect(parseSettingsSyncDocument(text)).toBeNull();
  });
});

describe("settings sync environments", () => {
  it("lists the environments in the document's order", () => {
    const content = parsed(
      JSON.stringify({
        schema: 1,
        environments: {
          [STUDIO]: {
            name: "Studio PC",
            os: "Windows",
            clientVersion: "2.0.0-preview.17",
            registeredAt: "2026-11-01T09:00:00+09:00",
            lastSyncAt: "2026-12-01T18:30:00+09:00",
          },
          [LAPTOP]: { name: "Laptop", os: "OSX", clientVersion: "2.0.0-preview.16" },
        },
      }),
    );

    expect(readSettingsSyncEnvironments(content)).toEqual([
      {
        id: STUDIO,
        name: "Studio PC",
        os: "Windows",
        clientVersion: "2.0.0-preview.17",
        lastSyncAt: "2026-12-01T09:30:00.000Z",
      },
      {
        id: LAPTOP,
        name: "Laptop",
        os: "OSX",
        clientVersion: "2.0.0-preview.16",
        lastSyncAt: null,
      },
    ]);
  });

  it("falls back for members that are missing or of another type", () => {
    const content = parsed(`{
      "environments": {
        "bare": {},
        "typed": { "name": 7, "os": null, "clientVersion": ["2"], "lastSyncAt": "yesterday" },
        "empty": { "name": "", "lastSyncAt": 1764547200 },
        "text": "Studio PC",
        "list": [],
        "none": null
      }
    }`);

    expect(readSettingsSyncEnvironments(content)).toEqual(
      ["bare", "typed", "empty"].map((id) => ({
        id,
        name: id,
        os: null,
        clientVersion: null,
        lastSyncAt: null,
      })),
    );
  });

  it.each([
    ["no environments member", "{}"],
    ["an environments array", '{"environments":[{"name":"Studio PC"}]}'],
    ["an environments string", '{"environments":"none"}'],
  ])("lists nothing for %s", (_, text) => {
    expect(readSettingsSyncEnvironments(parsed(text))).toEqual([]);
  });

  it("removes only the named entry and keeps what it does not know", () => {
    const content = parsed(
      JSON.stringify({
        schema: 1,
        future: { kept: true },
        environments: {
          [STUDIO]: { name: "Studio PC", future: 1 },
          [LAPTOP]: { name: "Laptop" },
        },
      }),
    );

    expect(removeSettingsSyncEnvironmentEntry(content, LAPTOP)).toBe(true);

    expect(content).toEqual({
      schema: 1,
      future: { kept: true },
      environments: { [STUDIO]: { name: "Studio PC", future: 1 } },
    });
    // Nothing is left to remove.
    expect(removeSettingsSyncEnvironmentEntry(content, LAPTOP)).toBe(false);
  });

  it.each([
    ["no environments member", "{}"],
    ["an environments array", `{"environments":["${LAPTOP}"]}`],
    ["another environment only", `{"environments":{"${STUDIO}":{}}}`],
  ])("changes nothing in a document with %s", (_, text) => {
    const content = parsed(text);

    expect(removeSettingsSyncEnvironmentEntry(content, LAPTOP)).toBe(false);
    expect(content).toEqual(JSON.parse(text));
  });

  it.each(["__proto__", "constructor", "toString", "hasOwnProperty"])(
    "treats the id %s as data",
    (id) => {
      const absent = parsed(`{"environments":{"${STUDIO}":{}}}`);
      expect(removeSettingsSyncEnvironmentEntry(absent, id)).toBe(false);
      expect(
        removeSettingsSyncEnvironmentValues(parsed('{"values":{"a":{"environments":{}}}}'), id),
      ).toBe(false);

      const present = parsed(`{"environments":{"${id}":{"name":"odd"},"${STUDIO}":{}}}`);
      expect(readSettingsSyncEnvironments(present).map((environment) => environment.id)).toEqual([
        id,
        STUDIO,
      ]);
      expect(removeSettingsSyncEnvironmentEntry(present, id)).toBe(true);
      expect(JSON.stringify(present)).toBe(`{"environments":{"${STUDIO}":{}}}`);
    },
  );
});

describe("settings sync environment values", () => {
  it("removes the environment's own values and keeps everything else", () => {
    const content = parsed(
      JSON.stringify({
        schema: 1,
        future: [1, 2],
        values: {
          // Another environment's value and the default stay.
          "View.Theme": { default: "Dark", environments: { [LAPTOP]: "Light", [STUDIO]: "Dark" } },
          // The last own value takes the now empty `environments` with it.
          "Editor.AutoSave": { default: true, environments: { [LAPTOP]: false } },
          // A key left without any slot is removed.
          "Editor.CachePath": { environments: { [LAPTOP]: "D:\\cache" } },
          // A slot this code does not know keeps its key.
          "Editor.Proxy": { future: 1, environments: { [LAPTOP]: "on" } },
          // Untouched keys stay as they are, even when they are empty.
          "View.Language": { default: "ja-JP" },
          "View.Scale": { environments: { [STUDIO]: 1.5 } },
          "Editor.Empty": {},
          "Editor.EmptyOwn": { environments: {} },
          "Editor.Odd": "text",
          "Editor.OddOwn": { environments: [LAPTOP] },
        },
      }),
    );

    expect(removeSettingsSyncEnvironmentValues(content, LAPTOP)).toBe(true);

    expect(content).toEqual({
      schema: 1,
      future: [1, 2],
      values: {
        "View.Theme": { default: "Dark", environments: { [STUDIO]: "Dark" } },
        "Editor.AutoSave": { default: true },
        "Editor.Proxy": { future: 1 },
        "View.Language": { default: "ja-JP" },
        "View.Scale": { environments: { [STUDIO]: 1.5 } },
        "Editor.Empty": {},
        "Editor.EmptyOwn": { environments: {} },
        "Editor.Odd": "text",
        "Editor.OddOwn": { environments: [LAPTOP] },
      },
    });
    expect(removeSettingsSyncEnvironmentValues(content, LAPTOP)).toBe(false);
  });

  it("removes a null value, which is a value too", () => {
    const content = parsed(`{"values":{"Editor.Font":{"environments":{"${LAPTOP}":null}}}}`);

    expect(removeSettingsSyncEnvironmentValues(content, LAPTOP)).toBe(true);
    expect(content).toEqual({ values: {} });
  });

  it.each([
    ["no values member", '{"schema":1}'],
    ["a values array", '{"values":[]}'],
    [
      "no value of the environment",
      `{"values":{"View.Theme":{"default":"Dark","environments":{"${STUDIO}":"Light"}}}}`,
    ],
  ])("changes nothing in a document with %s", (_, text) => {
    const content = parsed(text);

    expect(removeSettingsSyncEnvironmentValues(content, LAPTOP)).toBe(false);
    expect(content).toEqual(JSON.parse(text));
  });
});
