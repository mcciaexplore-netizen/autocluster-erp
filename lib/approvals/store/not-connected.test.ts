/**
 * The Approval System's persistence boundary while no database is connected:
 * reads answer with the "nothing stored" value, writes are refused with a 503 and the plain not-connected message (nothing is ever faked).
 */
import { describe, expect, it } from "vitest";
import { ApprovalsError } from "@/lib/approvals/errors";
import {
  ApprovalsNotConnectedError, NOT_CONNECTED_MESSAGE, approvalsStoreConnected, isNotConnected, notConnectedRead, notConnectedWrite,
} from "@/lib/approvals/store/not-connected";

describe("approvals/store/not-connected: the store is not connected", () => {
  it("approvalsStoreConnected() is false", () => {
    expect(approvalsStoreConnected()).toBe(false);
  });

  it("the message says the database is not connected and nothing can be saved or loaded", () => {
    expect(NOT_CONNECTED_MESSAGE).toBe(
      "The Approval System's database is not connected yet, so this cannot be saved or loaded. Screens open without data until it is connected.",
    );
  });
});

describe("approvals/store/not-connected: reads return the nothing-stored value", () => {
  it("an empty list stays an empty list", () => {
    expect(notConnectedRead("requests.list", [])).toEqual([]);
  });

  it("null stays null", () => {
    expect(notConnectedRead("requests.byId", null)).toBeNull();
  });

  it("zero stays zero", () => {
    expect(notConnectedRead("requests.count", 0)).toBe(0);
  });

  it("a documented default (an object) comes back as given, the very same value", () => {
    const nothing = { rows: [], total: 0 };
    expect(notConnectedRead("requests.page", nothing)).toBe(nothing);
  });

  it("a read never throws and never reports an error", () => {
    expect(() => notConnectedRead("anything.at.all", [])).not.toThrow();
  });
});

describe("approvals/store/not-connected: writes throw ApprovalsNotConnectedError (503)", () => {
  const caught = (): unknown => {
    try {
      notConnectedWrite("requests.insertDraftRequest");
    } catch (e) {
      return e;
    }
    return undefined;
  };

  it("a write throws", () => {
    expect(() => notConnectedWrite("requests.insertDraftRequest")).toThrow();
  });

  it("the error is an ApprovalsNotConnectedError, an ApprovalsError and an Error", () => {
    const e = caught();
    expect(e).toBeInstanceOf(ApprovalsNotConnectedError);
    expect(e).toBeInstanceOf(ApprovalsError);
    expect(e).toBeInstanceOf(Error);
  });

  it("the status is 503", () => {
    expect((caught() as ApprovalsNotConnectedError).status).toBe(503);
  });

  it("the message is NOT_CONNECTED_MESSAGE", () => {
    expect((caught() as ApprovalsNotConnectedError).message).toBe(NOT_CONNECTED_MESSAGE);
  });

  it("the error names the operation that was refused", () => {
    expect((caught() as ApprovalsNotConnectedError).operation).toBe("requests.insertDraftRequest");
  });

  it("the error can be constructed directly with the same status and message", () => {
    const e = new ApprovalsNotConnectedError("x.y");
    expect([e.status, e.message, e.operation]).toEqual([503, NOT_CONNECTED_MESSAGE, "x.y"]);
  });

  it("toThrow matches the not-connected message", () => {
    expect(() => notConnectedWrite("steps.claimStep")).toThrow(NOT_CONNECTED_MESSAGE);
  });

  it("a write that must report 'did anything change' still throws, it does not answer false", async () => {
    const claim = async () => notConnectedWrite("steps.claimStep");
    await expect(claim()).rejects.toBeInstanceOf(ApprovalsNotConnectedError);
  });
});

describe("approvals/store/not-connected: isNotConnected", () => {
  it("is true for the error a write throws", () => {
    expect(isNotConnected(new ApprovalsNotConnectedError("a.b"))).toBe(true);
  });

  it("is false for other errors and for non-errors", () => {
    expect([isNotConnected(new Error("x")), isNotConnected(new ApprovalsError("x", 503)), isNotConnected(null), isNotConnected(undefined), isNotConnected("x")]).toEqual([false, false, false, false, false]);
  });
});
