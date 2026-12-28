import { expect, test } from "bun:test";
import { dockerSocketPath } from "../src/harnesses/pentest/docker";

test("rootless Docker socket under XDG_RUNTIME_DIR is used when it exists", () => {
  const exists = (path: string) => path === "/run/user/1000/docker.sock";
  expect(dockerSocketPath({ XDG_RUNTIME_DIR: "/run/user/1000" }, exists)).toBe(
    "/run/user/1000/docker.sock",
  );
});

test("DOCKER_HOST unix socket wins over the rootless location", () => {
  expect(
    dockerSocketPath(
      { DOCKER_HOST: "unix:///custom/docker.sock", XDG_RUNTIME_DIR: "/run/user/1000" },
      () => true,
    ),
  ).toBe("/custom/docker.sock");
});

test("system socket is the fallback", () => {
  expect(dockerSocketPath({}, () => false)).toBe("/var/run/docker.sock");
  expect(dockerSocketPath({ XDG_RUNTIME_DIR: "/run/user/1000" }, () => false)).toBe(
    "/var/run/docker.sock",
  );
  expect(dockerSocketPath({ DOCKER_HOST: "tcp://127.0.0.1:2375" }, () => false)).toBe(
    "/var/run/docker.sock",
  );
});
