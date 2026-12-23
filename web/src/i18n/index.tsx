import { useEffect, useState } from "react";
import { id as idDictionary } from "./id";
import { getLang, setLang, subscribeLang, LANGS, LANG_LABELS, type Lang } from "./state";

export { getLang, setLang, LANGS, LANG_LABELS, type Lang };

export function useI18n() {
  const [lang, update] = useState<Lang>(getLang);
  useEffect(() => subscribeLang(update), []);
  return {
    lang,
    setLang,
    t: (text: string) => (getLang() === "id" ? (idDictionary[text] ?? text) : text),
  };
}
