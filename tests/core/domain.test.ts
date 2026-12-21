// normalizeDomain: the single validator of typed domains, and urlMatchesList: which open tabs a
// session must reload (architecture §5).
import { describe, expect, it } from "vitest";
import { normalizeDomain, urlMatchesList } from "../../src/core/domain";

describe("normalizeDomain", () => {
  it("S4.1: saves ' https://WWW.Instagram.com/ ' as instagram.com", () => {
    expect(normalizeDomain(" https://WWW.Instagram.com/ ")).toBe(
      "instagram.com",
    );
  });

  it("S4.1: strips scheme, port, path, query, fragment and a trailing dot", () => {
    expect(normalizeDomain("facebook.com")).toBe("facebook.com");
    expect(normalizeDomain("FACEBOOK.COM")).toBe("facebook.com");
    expect(normalizeDomain("http://facebook.com:8080/groups?x=1#top")).toBe(
      "facebook.com",
    );
    expect(normalizeDomain("facebook.com.")).toBe("facebook.com");
  });

  it("S4.1: strips only a leading www. and keeps other subdomains as typed", () => {
    expect(normalizeDomain("www.facebook.com")).toBe("facebook.com");
    expect(normalizeDomain("m.facebook.com")).toBe("m.facebook.com");
    expect(normalizeDomain("www2.facebook.com")).toBe("www2.facebook.com");
    expect(normalizeDomain("m.www.facebook.com")).toBe("m.www.facebook.com");
  });

  it("S4.1: converts non-ASCII domains to punycode", () => {
    expect(normalizeDomain("bücher.de")).toBe("xn--bcher-kva.de");
  });

  it("S4.2: rejects single-label names, empty input and whitespace", () => {
    for (const input of [
      "hello",
      "",
      "   ",
      "www",
      "www.",
      "a.com..",
      "www.com",
      "com.",
      "face book.com",
      "facebook.com\tx",
    ]) {
      expect(normalizeDomain(input), JSON.stringify(input)).toBeNull();
    }
  });

  it("D16: rejects IP addresses, localhost and credentials", () => {
    for (const input of [
      "192.168.1.1",
      "http://10.0.0.1:8080/",
      "1.2.3", // the URL parser reads this as the IP 1.2.0.3
      "[::1]",
      "localhost",
      "localhost:3000",
      "user@facebook.com",
      "https://user:secret@facebook.com",
    ]) {
      expect(normalizeDomain(input), input).toBeNull();
    }
  });

  it("D16: rejects other schemes and characters a blocking rule can't use", () => {
    for (const input of [
      "chrome://extensions",
      "ftp://facebook.com",
      "*.facebook.com",
      "face_book.com",
      "a..com",
      "-bad.com",
    ]) {
      expect(normalizeDomain(input), input).toBeNull();
    }
  });

  it("D16: rejects names longer than 253 characters or with a label longer than 63", () => {
    const label63 = "a".repeat(63);
    expect(normalizeDomain(`${label63}.com`)).toBe(`${label63}.com`);
    expect(normalizeDomain(`${"a".repeat(64)}.com`)).toBeNull();
    const long = `${Array.from({ length: 4 }, () => label63).join(".")}.com`; // 255 chars
    expect(long.length).toBeGreaterThan(253);
    expect(normalizeDomain(long)).toBeNull();
  });

  it("D16: rejects backslashes, percent signs and control characters the parser would rewrite", () => {
    // Without this, "a.com%2eevil.com" would be saved as a.com.evil.com and "a.com\@evil.com" as
    // a.com: a different site from the one typed.
    for (const input of [
      "a.com%2eevil.com",
      "a.com\\@evil.com",
      "https://a.com\\evil.com",
      "face\u0000book.com",
      "facebook.com\u007f",
    ]) {
      expect(normalizeDomain(input), JSON.stringify(input)).toBeNull();
    }
  });

  it("S4.1: still strips an ordinary path, query or fragment", () => {
    expect(normalizeDomain("facebook.com/groups/123?ref=home#top")).toBe(
      "facebook.com",
    );
  });
});

describe("urlMatchesList", () => {
  const list = ["facebook.com", "instagram.com"];

  it("S2.1: matches a listed domain, its www. form, paths and other subdomains", () => {
    for (const url of [
      "https://facebook.com/",
      "https://www.facebook.com/x",
      "http://m.facebook.com/groups?x=1#top",
      "https://a.b.instagram.com/",
    ]) {
      expect(urlMatchesList(url, list), url).toBe(true);
    }
  });

  it("S2.1: ignores the port, letter case and a trailing dot, as the blocking rule does", () => {
    for (const url of [
      "http://facebook.com:8080/",
      "https://FACEBOOK.com/",
      "https://facebook.com./",
    ]) {
      expect(urlMatchesList(url, list), url).toBe(true);
    }
  });

  it("S2.2: does not match look-alike hosts or unlisted sites", () => {
    for (const url of [
      "https://notfacebook.com/",
      "https://facebook.com.evil.com/",
      "https://facebook.co/",
      "https://user@facebook.com.evil.com/",
      "https://facebook.com@evil.com/",
      "https://example.com/facebook.com",
      "https://example.com/?u=https://facebook.com",
    ]) {
      expect(urlMatchesList(url, list), url).toBe(false);
    }
  });

  it("S2.4: returns false, never throws, for non-web pages, malformed URLs and a missing URL", () => {
    for (const url of [
      "chrome://extensions",
      "about:blank",
      "chrome-extension://abcdefghijklmnop/popup/popup.html",
      "file:///Users/me/facebook.com.html",
      "not a url",
      "",
      undefined,
    ]) {
      expect(urlMatchesList(url, list), String(url)).toBe(false);
    }
  });

  it("S2.3: an empty list matches nothing", () => {
    expect(urlMatchesList("https://facebook.com/", [])).toBe(false);
  });
});
