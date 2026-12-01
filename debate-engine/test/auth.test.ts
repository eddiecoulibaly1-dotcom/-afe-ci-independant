import test from "node:test";
import assert from "node:assert/strict";
import { authenticateRequest, publicAuthConfig } from "../src/auth.js";

const envKeys = [
  "SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY"
] as const;

function withEnv(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  for (const key of envKeys) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  return run().finally(() => {
    for (const key of envKeys) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

async function withFetchMock(
  mock: typeof fetch,
  run: () => Promise<void>
) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const validEnv = {
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "public-key",
  SUPABASE_ANON_KEY: undefined,
  SUPABASE_SECRET_KEY: "server-secret",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-secret"
};

test("auth fails closed when the public Supabase key is missing even if server secrets exist", async () => {
  await withEnv({
    ...validEnv,
    SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_ANON_KEY: undefined
  }, async () => {
    let calls = 0;
    await withFetchMock((async () => { calls++; throw new Error("fetch must not run"); }) as typeof fetch, async () => {
      assert.equal(publicAuthConfig(), null);
      assert.equal(await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never), null);
      assert.equal(calls, 0);
    });
  });
});

test("public auth configuration does not require or expose server secrets", async () => {
  await withEnv({
    ...validEnv,
    SUPABASE_SECRET_KEY: undefined,
    SUPABASE_SERVICE_ROLE_KEY: undefined
  }, async () => {
    assert.deepEqual(publicAuthConfig(), {
      supabaseUrl: "https://example.supabase.co",
      url: "https://example.supabase.co",
      publishableKey: "public-key"
    });
  });
});

test("Supabase URL suffixes and trailing slashes normalize to the project origin", async () => {
  const cases = [
    "https://example.supabase.co/",
    "https://example.supabase.co/auth/v1",
    "https://example.supabase.co/auth/v1/",
    "https://example.supabase.co/rest/v1",
    "https://example.supabase.co/rest/v1/"
  ];
  await withEnv(validEnv, async () => {
    for (const input of cases) {
      process.env.SUPABASE_URL = input;
      assert.equal(publicAuthConfig()?.url, "https://example.supabase.co", input);
      assert.equal(publicAuthConfig()?.supabaseUrl, "https://example.supabase.co", input);
    }
  });
});

test("invalid Supabase URL schemes, credentials and malformed URLs fail closed without fetch", async () => {
  const cases = [
    "ftp://example.supabase.co",
    "javascript:alert(1)",
    "https://user:pass@example.supabase.co",
    "not-a-url",
    "https://",
    "file:///tmp/supabase"
  ];
  await withEnv(validEnv, async () => {
    let calls = 0;
    await withFetchMock((async () => { calls++; throw new Error("fetch must not run"); }) as typeof fetch, async () => {
      for (const input of cases) {
        process.env.SUPABASE_URL = input;
        assert.equal(publicAuthConfig(), null, input);
        assert.equal(await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never), null, input);
      }
      assert.equal(calls, 0);
    });
  });
});

test("auth validates caller token with public key and accepts case-insensitive Bearer scheme", async () => {
  await withEnv(validEnv, async () => {
    let calledUrl = "";
    let receivedHeaders: HeadersInit | undefined;
    await withFetchMock((async (input: URL | RequestInfo, init?: RequestInit) => {
      calledUrl = String(input);
      receivedHeaders = init?.headers;
      return new Response(JSON.stringify({
        id: "11111111-1111-4111-8111-111111111111",
        email: "test@example.ci",
        role: "authenticated"
      }), { status: 200 });
    }) as typeof fetch, async () => {
      const user = await authenticateRequest({ headers: { authorization: "bEaReR user-access-token" } } as never);
      assert.deepEqual(user, {
        id: "11111111-1111-4111-8111-111111111111",
        email: "test@example.ci",
        role: "authenticated"
      });
      assert.equal(calledUrl, "https://example.supabase.co/auth/v1/user");
      const headers = new Headers(receivedHeaders);
      assert.equal(headers.get("apikey"), "public-key");
      assert.equal(headers.get("authorization"), "Bearer user-access-token");
      assert.notEqual(headers.get("apikey"), "server-secret");
      assert.notEqual(headers.get("apikey"), "service-role-secret");
    });
  });
});

test("malformed, empty, whitespace-containing and oversized bearer values are rejected without fetch", async () => {
  const invalidHeaders = [
    undefined,
    "Basic abc",
    "Bearer",
    "Bearer ",
    "Bearer   ",
    "Bearer token with spaces",
    "Bearer token\twith-tab",
    "Bearer token\nwith-newline",
    "Bearer " + "x".repeat(8193)
  ];
  await withEnv(validEnv, async () => {
    let calls = 0;
    await withFetchMock((async () => { calls++; throw new Error("fetch must not run"); }) as typeof fetch, async () => {
      for (const authorization of invalidHeaders) {
        const req = { headers: authorization === undefined ? {} : { authorization } };
        assert.equal(await authenticateRequest(req as never), null, String(authorization).slice(0, 32));
      }
      assert.equal(calls, 0);
    });
  });
});

test("non-OK Supabase responses reject authentication", async () => {
  await withEnv(validEnv, async () => {
    await withFetchMock((async () => new Response(JSON.stringify({ message: "invalid token" }), { status: 401 })) as typeof fetch, async () => {
      assert.equal(await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never), null);
    });
  });
});

test("successful HTTP responses with malformed JSON or no user id reject authentication", async () => {
  await withEnv(validEnv, async () => {
    const responses = [
      new Response("not-json", { status: 200 }),
      new Response(JSON.stringify({ email: "no-id@example.ci" }), { status: 200 }),
      new Response(JSON.stringify({ id: "" }), { status: 200 })
    ];
    for (const response of responses) {
      await withFetchMock((async () => response) as typeof fetch, async () => {
        assert.equal(await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never), null);
      });
    }
  });
});

test("network and timeout-like fetch failures reject authentication", async () => {
  await withEnv(validEnv, async () => {
    const errors = [new Error("network unavailable"), Object.assign(new Error("timeout"), { name: "TimeoutError" })];
    for (const error of errors) {
      await withFetchMock((async () => { throw error; }) as typeof fetch, async () => {
        assert.equal(await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never), null);
      });
    }
  });
});

test("anonymous key fallback remains public-only when publishable key is absent", async () => {
  await withEnv({
    ...validEnv,
    SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_ANON_KEY: "anon-public-key"
  }, async () => {
    let receivedHeaders: HeadersInit | undefined;
    await withFetchMock((async (_input: URL | RequestInfo, init?: RequestInit) => {
      receivedHeaders = init?.headers;
      return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
    }) as typeof fetch, async () => {
      const result = await authenticateRequest({ headers: { authorization: "Bearer valid-token" } } as never);
      assert.equal(result?.id, "user-1");
      assert.equal(new Headers(receivedHeaders).get("apikey"), "anon-public-key");
    });
  });
});

test("auth request uses GET, rejects redirects and carries the timeout signal", async () => {
  await withEnv(validEnv, async () => {
    let init: RequestInit | undefined;
    await withFetchMock((async (_input: URL | RequestInfo, requestInit?: RequestInit) => {
      init = requestInit;
      return new Response(JSON.stringify({ id: "user-2" }), { status: 200 });
    }) as typeof fetch, async () => {
      assert.equal((await authenticateRequest({ headers: { authorization: "Bearer token" } } as never))?.id, "user-2");
      assert.equal(init?.method, "GET");
      assert.equal(init?.redirect, "error");
      assert.ok(init?.signal instanceof AbortSignal, "request must carry an abort timeout signal");
    });
  });
});

test("auth rejects redirect-related fetch failures fail-closed", async () => {
  await withEnv(validEnv, async () => {
    await withFetchMock((async () => { throw new TypeError("redirect mode error"); }) as typeof fetch, async () => {
      assert.equal(await authenticateRequest({ headers: { authorization: "Bearer token" } } as never), null);
    });
  });
});

test("auth rejects non-string or blank user ids from Supabase", async () => {
  await withEnv(validEnv, async () => {
    const invalidUsers = [{ id: 42 }, { id: null }, { id: "   " }, {}];
    for (const user of invalidUsers) {
      await withFetchMock((async () => new Response(JSON.stringify(user), { status: 200 })) as typeof fetch, async () => {
        assert.equal(await authenticateRequest({ headers: { authorization: "Bearer token" } } as never), null);
      });
    }
  });
});

test("auth sanitizes optional response fields and returns only typed user data", async () => {
  await withEnv(validEnv, async () => {
    const payload = { id: " user-3 ", email: 7, role: { admin: true }, unexpected: "extra" };
    await withFetchMock((async () => new Response(JSON.stringify(payload), { status: 200 })) as typeof fetch, async () => {
      assert.deepEqual(await authenticateRequest({ headers: { authorization: "Bearer token" } } as never), { id: "user-3" });
    });
  });
});