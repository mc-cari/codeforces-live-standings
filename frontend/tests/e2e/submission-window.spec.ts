import { expect, test } from '@playwright/test';
import fixture from '../fixtures/codeforces-566-hacks.json';

test('live submission window follows the latest rows and preserves older reading position', async ({ page }, info) => {
  await page.clock.install();
  const contest = {
    ...fixture.standings.contest, phase: 'CODING',
    startTimeSeconds: Math.floor(Date.now() / 1_000) - 600, relativeTimeSeconds: 600,
  };
  const base = fixture.submissions[0];
  const submissions = Array.from({ length: 180 }, (_, index) => ({
    ...base, id: index + 1, relativeTimeSeconds: index, creationTimeSeconds: contest.startTimeSeconds + index,
  }));
  let visibleCount = 178;
  await page.route('**/api/codeforces?**', (route) => {
    const method = new URL(route.request().url()).searchParams.get('method');
    const responses: Record<string, unknown> = {
      'contest.info': contest,
      'contest.standings': { ...fixture.standings, contest },
      'contest.status': submissions.slice(0, visibleCount),
    };
    return route.fulfill({ json: { status: 'OK', result: responses[method || ''] || [] } });
  });
  await page.goto('/contests/566/standings?contestType=normal&handles=Misha100896&handles=fruwajacybyk');
  if (info.project.name.includes('mobile')) await page.getByRole('tab', { name: 'Submissions' }).click();
  const scroller = page.locator('[data-submission-scroll]');
  const rows = scroller.locator('[data-feed-key]');
  const row = (id: number) => scroller.locator(`[data-feed-key="submission:${id}"]`);
  await expect(row(178)).toBeInViewport();
  expect(await rows.count()).toBeLessThan(65);

  visibleCount = 179;
  await page.clock.fastForward(3_000);
  await expect(row(179)).toBeInViewport();

  await scroller.evaluate((element) => { element.scrollTop = 960; });
  await expect(row(33)).toBeInViewport();
  const offsetOfOlderRow = () => row(33).evaluate((element) => (
    element.getBoundingClientRect().top
    - (element.closest('[data-submission-scroll]')?.getBoundingClientRect().top ?? 0)
  ));
  const before = await offsetOfOlderRow();
  const nextStatus = page.waitForResponse(async (response) => (
    new URL(response.url()).searchParams.get('method') === 'contest.status'
    && (await response.json()).result.length === 180
  ));
  visibleCount = 180;
  await page.clock.fastForward(3_000);
  await nextStatus;
  await expect(row(33)).toBeInViewport();
  expect(await offsetOfOlderRow()).toBeCloseTo(before);
  await expect(row(180)).toHaveCount(0);

  await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect(row(180)).toBeInViewport();
});
