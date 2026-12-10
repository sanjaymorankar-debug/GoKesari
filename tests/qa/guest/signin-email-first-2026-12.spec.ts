/**
 * Sign-in, PR #736 (owner, 30-Nov-2026): e-mail first, the mobile as the fallback. Production-safe: the
 * /signin page is read and the channel switch pressed; no code is requested.
 */
import { open } from "../lib/shopping-helpers";
import { expect, qa } from "../lib/record";
import { TARGET } from "../lib/target";

qa("TC-LGN-001", "/signin opens on e-mail: 'Login with your email', one box with an e-mail keyboard, Get code after I agree", async ({ page }) => {
  await open(page, "/signin");
  const form = page.getByTestId("otp-signin");
  await expect(form).toBeVisible();
  await expect(form).toContainText("Login with your email");
  const box = form.getByRole("textbox", { name: "Mobile number or email" });
  await expect(box).toBeVisible();
  await expect(box).toHaveAttribute("inputmode", "email");
  await expect(box).toHaveAttribute("placeholder", "Email address");
  await expect(form.getByRole("button", { name: "Get code" })).toBeVisible();
  return `${TARGET}: e-mail first (inputmode email, placeholder "Email address")`;
}, { mobile: true });

qa("TC-LGN-002", "/signin: 'Use mobile number instead' switches to the mobile box and back to e-mail", async ({ page }) => {
  await open(page, "/signin");
  const form = page.getByTestId("otp-signin");
  const sw = form.getByTestId("signin-switch-channel");
  await expect(sw).toHaveText("No email, or the code didn't arrive? Use mobile number instead");
  await sw.click();
  await expect(form).toContainText("Login with your mobile number");
  const box = form.getByRole("textbox", { name: "Mobile number or email" });
  await expect(box).toHaveAttribute("inputmode", "numeric");
  await expect(box).toHaveAttribute("placeholder", "10-digit mobile number");
  await expect(sw).toHaveText("Use email instead");
  await sw.click();
  await expect(form).toContainText("Login with your email");
  return `${TARGET}: e-mail → mobile → e-mail`;
}, { mobile: true });
