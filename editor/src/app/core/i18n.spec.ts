import { decimal, hintOf, lang, nameOf, savedLang, setLang, t } from "./i18n";

describe("the page's language", () => {
  // The specs speak Ukrainian (src/test-setup.ts), so each one here ends in it.
  afterEach(() => setLang("uk"));

  it("starts in English unless the person picked Ukrainian on this device", () => {
    expect(savedLang(() => null)).toBe("en");
    expect(savedLang(() => "en")).toBe("en");
    expect(savedLang(() => "uk")).toBe("uk");
    expect(savedLang(() => "uk-UA")).toBe("en");
    expect(
      savedLang(() => {
        throw new Error("no storage in this window");
      }),
    ).toBe("en");
  });

  it("remembers a pick of Ukrainian for the next visit, and a pick of English too", () => {
    localStorage.removeItem("ce.lang");
    expect(savedLang()).toBe("en");
    setLang("uk");
    expect(localStorage.getItem("ce.lang")).toBe("uk");
    expect(document.documentElement.lang).toBe("uk");
    expect(savedLang()).toBe("uk");
    setLang("en");
    expect(savedLang()).toBe("en");
  });

  it("speaks Ukrainian once picked and English once switched, and keeps the choice", () => {
    expect(lang()).toBe("uk");
    expect(t("Зберегти")).toBe("Зберегти");
    setLang("en");
    expect(t("Зберегти")).toBe("Save");
    expect(localStorage.getItem("ce.lang")).toBe("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("fills {places}, and a text with no English stays Ukrainian", () => {
    setLang("en");
    expect(t("Рядок {n} з {total}", { n: 2, total: 5 })).toBe("Row 2 of 5");
    expect(t("Такого тексту в словнику немає")).toBe("Такого тексту в словнику немає");
    expect(t("Записано {done} з {total}", { done: 1 })).toBe("Recorded 1 of {total}");
  });

  it("names what editor.json names, in English where it has English", () => {
    const field = { title: "Питання", hint: "Коротко", i18n: { en: { title: "Question" } } };
    expect([nameOf(field), hintOf(field)]).toEqual(["Питання", "Коротко"]);
    setLang("en");
    expect([nameOf(field), hintOf(field)]).toEqual(["Question", "Коротко"]);
    expect(nameOf({ title: "Факти" })).toBe("Факти");
  });

  it("writes the decimal point as the language does", () => {
    expect(decimal("1.5")).toBe("1,5");
    setLang("en");
    expect(decimal("1.5")).toBe("1.5");
  });
});
