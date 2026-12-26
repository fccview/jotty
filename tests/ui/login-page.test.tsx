import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/app/_server/actions/users", () => ({ hasUsers: async () => true }));
vi.mock("@/app/_components/GlobalComponents/Auth/AuthShell", () => ({
  AuthShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/app/_components/GlobalComponents/Auth/LoginForm", () => ({
  default: ({ ssoEnabled }: { ssoEnabled: boolean }) => <form data-sso={String(ssoEnabled)} />,
}));
vi.mock("@/app/_components/GlobalComponents/Auth/SsoOnlyLogin", () => ({
  SsoOnlyLogin: () => <p>sso only</p>,
}));

import LoginPage from "@/app/(loggedOutRoutes)/auth/login/page";
import { SsoErrorCodes } from "@/app/_consts/sso";

const show = async (params: Record<string, string> = {}) =>
  renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(params) }));

describe("the login page on an instance that only shows SSO", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_MODE", "oidc");
    vi.stubEnv("SSO_FALLBACK_LOCAL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("shows the password form when SSO asked for the password first", async () => {
    expect(await show({ error: SsoErrorCodes.PASSWORD_NEEDED })).toContain('<form data-sso="true">');
  });

  it("keeps showing only SSO otherwise", async () => {
    expect(await show()).toBe("<p>sso only</p>");
    expect(await show({ error: SsoErrorCodes.UNAUTHORIZED })).toBe("<p>sso only</p>");
  });
});
