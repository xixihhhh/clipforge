import { describe, it, expect } from "vitest";
import { isBlockedIp, assertPublicUrl } from "@/lib/ssrf-guard";

describe("isBlockedIp", () => {
  it("拦截私网/回环/链路本地/保留 IPv4", () => {
    for (const ip of [
      "127.0.0.1", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1",
      "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "255.255.255.255",
    ]) {
      expect(isBlockedIp(ip)).toBe(true);
    }
  });

  it("放行公网 IPv4（含 172.16/12 与 100.64/10 的边界外）", () => {
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "192.167.0.1", "100.63.0.1", "13.107.21.200"]) {
      expect(isBlockedIp(ip)).toBe(false);
    }
  });

  it("IPv6：回环/链路本地/ULA/映射内网 拦截，公网放行", () => {
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("0:0:0:0:0:0:0:1")).toBe(true);
    expect(isBlockedIp("0:0:0:0:0:0:0:0")).toBe(true);
    expect(isBlockedIp("fe80::1")).toBe(true);
    expect(isBlockedIp("fe81::1")).toBe(true);
    expect(isBlockedIp("febf::1")).toBe(true);
    expect(isBlockedIp("fe81::1%eth0")).toBe(true);
    expect(isBlockedIp("fc00::1")).toBe(true);
    expect(isBlockedIp("fd12::1")).toBe(true);
    expect(isBlockedIp("ff02::1")).toBe(true);
    expect(isBlockedIp("::ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::ffff:7f00:1")).toBe(true);
    expect(isBlockedIp("::ffff:a9fe:a9fe")).toBe(true);
    expect(isBlockedIp("::ffff:a00:1")).toBe(true);
    expect(isBlockedIp("::ffff:ac10:1")).toBe(true);
    expect(isBlockedIp("::ffff:c0a8:101")).toBe(true);
    expect(isBlockedIp("::ffff:6440:1")).toBe(true);
    expect(isBlockedIp("0:0:0:0:0:ffff:127.0.0.1")).toBe(true);
    expect(isBlockedIp("::7f00:1")).toBe(true);
    expect(isBlockedIp("::ffff:0:127.0.0.1")).toBe(true);
    expect(isBlockedIp("64:ff9b::a9fe:a9fe")).toBe(true);
    expect(isBlockedIp("64:ff9b:1::1")).toBe(true);
    expect(isBlockedIp("2002:7f00:0001::")).toBe(true);
    expect(isBlockedIp("::ffff:0808:0808")).toBe(false);
    expect(isBlockedIp("64:ff9b::0808:0808")).toBe(false);
    expect(isBlockedIp("2002:0808:0808::")).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
  });

  it("非法 IP 一律拦", () => {
    expect(isBlockedIp("notanip")).toBe(true);
    expect(isBlockedIp("")).toBe(true);
  });
});

describe("assertPublicUrl（IP 字面量，无需 DNS）", () => {
  it("内网/元数据/回环 IP 抛错", async () => {
    await expect(assertPublicUrl("http://127.0.0.1/")).rejects.toThrow();
    await expect(assertPublicUrl("http://169.254.169.254/latest/meta-data/")).rejects.toThrow();
    await expect(assertPublicUrl("http://10.0.0.5:6379/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:127.0.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("https://[::ffff:169.254.169.254]/latest/meta-data/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:10.0.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:172.16.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:192.168.1.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:100.64.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::127.0.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[0:0:0:0:0:ffff:127.0.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[64:ff9b::169.254.169.254]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[2002:7f00:0001::]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[fe81::1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[ff02::1]/")).rejects.toThrow();
  });

  it("非 http/https 协议抛错", async () => {
    await expect(assertPublicUrl("ftp://8.8.8.8/")).rejects.toThrow();
    await expect(assertPublicUrl("file:///etc/passwd")).rejects.toThrow();
    await expect(assertPublicUrl("not a url")).rejects.toThrow();
  });

  it("公网 IP 字面量通过", async () => {
    await expect(assertPublicUrl("http://8.8.8.8/")).resolves.toBeUndefined();
    await expect(assertPublicUrl("http://[::ffff:8.8.8.8]/")).resolves.toBeUndefined();
  });
});
