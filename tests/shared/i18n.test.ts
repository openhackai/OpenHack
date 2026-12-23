import { describe, expect, test } from "bun:test";
import { tLang } from "../../src/shared/i18n";

describe("i18n tLang", () => {
  test("returns English strings unchanged", () => {
    expect(tLang("en", "Settings")).toBe("Settings");
    expect(tLang("en", "No matches for “foo”.")).toBe("No matches for “foo”.");
  });

  test("translates exact dictionary keys to Indonesian", () => {
    // Nav labels kept in English by glossary
    expect(tLang("id", "Settings")).toBe("Settings");
    expect(tLang("id", "Dashboard")).toBe("Dashboard");
    // Content strings translated
    expect(tLang("id", "Scan failed")).toBe("Pemindaian gagal");
    expect(tLang("id", "No findings.")).toBe("Tidak ada temuan.");
  });

  test("passes unknown strings through", () => {
    expect(tLang("id", "some-random-id-123")).toBe("some-random-id-123");
    expect(tLang("id", "")).toBe("");
  });

  test("translates strings with surrounding whitespace", () => {
    expect(tLang("id", "  Scan failed  ")).toBe("  Pemindaian gagal  ");
  });

  test("interpolates named params", () => {
    expect(tLang("id", "Open :{port}", { port: 6969 })).toBe("Buka :6969");
    expect(tLang("id", "Update to {version}", { version: "2.2.0" })).toBe("Perbarui ke 2.2.0");
  });

  test("matches dynamic port patterns", () => {
    expect(tLang("id", "The dashboard runs on port 6969.")).toBe("Dasbor berjalan di port 6969.");
    expect(tLang("id", "Saved. Restart the dashboard for port 6970.")).toBe(
      "Disimpan. Mulai ulang dasbor untuk port 6970.",
    );
  });

  test("matches dynamic version/status patterns", () => {
    expect(tLang("id", "Version 2.1.2 is available.")).toBe("Versi 2.1.2 tersedia.");
    expect(tLang("id", "Updating to 2.1.2…")).toBe("Memperbarui ke 2.1.2…");
    expect(tLang("id", "OpenHack 2.1.1 is up to date.")).toBe("OpenHack 2.1.1 sudah versi terbaru.");
  });

  test("matches dynamic count patterns", () => {
    expect(tLang("id", "1 finding")).toBe("1 temuan");
    expect(tLang("id", "12 findings")).toBe("12 temuan");
    expect(tLang("id", "3 scans")).toBe("3 pemindaian");
  });

  test("matches quoted dynamic query patterns", () => {
    expect(tLang("id", "No matches for “foo”.")).toBe("Tidak ada yang cocok dengan “foo”.");
    expect(tLang("id", "No project matches “acme”")).toBe("Tidak ada proyek yang cocok dengan “acme”");
  });

  test("matches CLI path/id patterns", () => {
    expect(tLang("id", "Scan not found: abc123")).toBe("Pemindaian tidak ditemukan: abc123");
    expect(tLang("id", "No project found at /tmp/demo.")).toBe("Proyek tidak ditemukan di /tmp/demo.");
  });
});
