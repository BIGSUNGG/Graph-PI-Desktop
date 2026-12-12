/**
 * Astryx `Selector` 조작 헬퍼. 네이티브 `select` 와 달리 선택지는 열었을 때만 보이고,
 * 트리거는 `role="combobox"` 버튼이다. 닫힌 목록도 DOM 에 남으므로 트리거의
 * `aria-controls` 로 그 목록만 집는다(대화상자에 Selector 가 여러 개일 수 있다).
 */
import { expect, type Locator, type Page } from '@playwright/test'

async function openSelector(trigger: Locator): Promise<Locator> {
  await trigger.click()
  const id = await trigger.getAttribute('aria-controls')
  const listbox =
    id === null ? trigger.page().getByRole('listbox') : trigger.page().locator(`[id="${id}"][role="listbox"]`)
  await expect(listbox).toBeVisible()
  return listbox
}

/** 선택지 텍스트를 읽고 목록을 닫는다. */
export async function selectorOptions(page: Page, trigger: Locator): Promise<string[]> {
  const listbox = await openSelector(trigger)
  const texts = await listbox.getByRole('option').allTextContents()
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return texts.map((text) => text.trim())
}

/** 목록에서 이름으로 고른다. */
export async function chooseOption(trigger: Locator, name: string): Promise<void> {
  const listbox = await openSelector(trigger)
  await listbox.getByRole('option', { name, exact: true }).click()
  await expect(listbox).toBeHidden()
}
