import { expect, test } from "vitest";
import { channel, fromPeer } from "../src/protocol";

const peer = {} as Window;
const origin = "chrome://obsidianlivenote";
const token = "first pane";
const event = {
  data: { channel, token, type: "ready" },
  source: null,
  origin,
  isTrusted: true,
} as unknown as MessageEvent;

test("Gecko chrome messages with null source require the trusted origin and matching pane token", () => {
  expect(fromPeer(event, peer, token, origin)).toBe(true);
  expect(fromPeer(event, peer, "other pane", origin)).toBe(false);
  expect(fromPeer(event, peer, token, "")).toBe(false);
  expect(fromPeer({ ...event, isTrusted: false }, peer, token, origin)).toBe(
    false,
  );
  expect(fromPeer({ ...event, origin: "" }, peer, token, "")).toBe(true);
  expect(
    fromPeer({ ...event, data: { channel, token: "" } }, peer, "", origin),
  ).toBe(false);
});

test("an available message source must be the exact peer", () => {
  const browser = { ...event, source: peer, origin: "http://localhost" };
  expect(fromPeer(browser, peer, token, origin)).toBe(true);
  expect(fromPeer(browser, {} as Window, token, origin)).toBe(false);
  expect(
    fromPeer(
      { ...browser, data: { channel: "wrong", token } },
      peer,
      token,
      origin,
    ),
  ).toBe(false);
});
