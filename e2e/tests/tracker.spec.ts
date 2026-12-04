import { test, expect } from "@playwright/test";

const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const email = `e2e-${run}@example.com`;
const password = "password123";

test.beforeAll(async ({ request }) => {
  // Create a fresh user directly through the API.
  const res = await request.post("http://localhost:3000/auth/signup", {
    data: { email, password, name: "E2E User" },
  });
  expect(res.status()).toBe(201);
});

test("log in, create a task, change status, comment", async ({ page }) => {
  // Log in through the real form.
  await page.goto("/");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("E2E User")).toBeVisible();

  // Create a project.
  await page.getByPlaceholder("New project name").fill("E2E Project");
  await page.getByRole("button", { name: "Create" }).click();
  await page.getByRole("button", { name: "E2E Project" }).click();

  // Create a task.
  await page.getByRole("button", { name: "+ New task" }).click();
  await page.getByPlaceholder("Title").fill("Write E2E tests");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("cell", { name: "Write E2E tests" })).toBeVisible();

  // Open it and move it to in progress.
  await page.getByRole("cell", { name: "Write E2E tests" }).click();
  await page.getByRole("combobox").selectOption("in_progress");
  await expect(page.getByText("moved it from todo to in_progress")).toBeVisible();

  // Add a comment.
  await page.getByPlaceholder("Add a comment").fill("Looks good");
  await page.getByRole("button", { name: "Post" }).click();
  await expect(page.getByText("Looks good")).toBeVisible();
});