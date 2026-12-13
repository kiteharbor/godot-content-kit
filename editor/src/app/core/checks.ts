import { t } from "./i18n";
import { ID_RE, type Field } from "./models";

/**
 * A value the server would refuse anyway, said before the save in the person's words; null when
 * it may go. The row's form and "Зберегти все" both ask it.
 */
export function localCheck(f: Field, v: string, isNew: boolean): string | null {
  if (f.type === "id" && isNew && !ID_RE.test(v)) return v ? t("Таке ID не підійде.") : t("Вкажіть ID.");
  if (f.type === "number" && v && !/^-?\d+(\.\d+)?$/.test(v))
    return /^-?\d+,\d+$/.test(v) ? t("Число пишіть з крапкою, наприклад 1.5.") : t("Тут має бути число.");
  if (f.type === "url" && v && !/^https?:\/\/\S+$/i.test(v)) return t("Тут має бути посилання на сайт (https://...).");
  if (f.type === "text" && v.includes("\n")) return t("Тут має бути один рядок.");
  return null;
}
