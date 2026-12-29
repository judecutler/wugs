//! Which language tag each piece of a FLEx file carries, and which segment
//! translates which. FLEx looks every `lang` up among its writing systems by
//! BCP 47 tag, so a project's three-letter code becomes the two-letter one
//! where there is one, and a language with no code a private-use tag.

use wugs_core::Project;

use crate::flextext::TIER_FREE;

/// ISO 639-3 codes with a two-letter form, each written as `turtr`.
const TWO_LETTER: &str = include_str!("iso639-1.txt");

/// A language code as BCP 47 writes it: `tur` as `tr`, `tur-Latn` as `tr-Latn`,
/// a Glottocode as `qaa-x-stan1293`.
pub fn bcp47(code: &str) -> String {
    let code = code.trim();
    let (first, rest) = code.split_once('-').map_or((code, None), |(a, b)| (a, Some(b)));
    if rest.is_none() && wugs_core::language::valid_glottocode(first) {
        return format!("qaa-x-{first}");
    }
    let short = TWO_LETTER.split_whitespace().find(|p| p.len() == 5 && p[..3] == *first).map_or(first, |p| &p[3..]);
    rest.map_or_else(|| short.to_string(), |r| format!("{short}-{r}"))
}

/// The tag of the language the project is about.
pub fn vernacular(project: &Project) -> Result<String, String> {
    let l = project.project_language()?;
    Ok(match (l.iso.is_empty(), l.glottocode.is_empty()) {
        (false, _) => bcp47(&l.iso),
        (true, false) => bcp47(&l.glottocode),
        (true, true) => "qaa-x-unknown".to_string(),
    })
}

/// A tier's role; FLEx's free translations, and an ELAN symbolic association
/// that names none, read as translations.
pub fn tier_role(project: &Project, tier: &str) -> Result<Option<String>, String> {
    let p = &project.proj;
    if let Some(role) = p.field_str(tier, "role")? {
        return Ok(Some(role));
    }
    let free = p.field_str(tier, "origin")?.as_deref() == Some(TIER_FREE);
    let association = p.field_str(tier, "kind")?.as_deref() == Some("symbolic-association");
    Ok((free || association).then(|| "translation".to_string()))
}

/// A sentence's translations with their tracks' languages: the ones paired
/// with it, else the timed one overlapping it most.
pub fn translations_of(project: &Project, segment: &str) -> Result<Vec<(Option<String>, String)>, String> {
    Ok(translation_segments(project, segment)?.into_iter().map(|(_, lang, content)| (lang, content)).collect())
}

/// The same with each translation's own segment: `(segment, language, content)`.
pub fn translation_segments(project: &Project, segment: &str) -> Result<Vec<(String, Option<String>, String)>, String> {
    let p = &project.proj;
    let mut out = Vec::new();
    for child in p.children_by_ref("parent", segment, "segment")? {
        if p.is_tombstoned(&child)? {
            continue;
        }
        let tier = p.field_str(&child, "tier")?.unwrap_or_default();
        if tier_role(project, &tier)?.as_deref() != Some("translation") {
            continue;
        }
        let content = p.field_str(&child, "content")?.unwrap_or_default();
        if !content.trim().is_empty() {
            out.push((child, p.field_text(&tier, "language")?, content));
        }
    }
    if !out.is_empty() {
        return Ok(out);
    }
    // A timed sentence with no paired translation: the translation segment
    // overlapping it most on a time-aligned translation track (ELAN's shape,
    // and the tutorial's), as CLDF's examples pair them.
    let (Some(start), Some(end)) = (p.field_num(segment, "start")?, p.field_num(segment, "end")?) else { return Ok(out) };
    let Some(text) = p.field_str(segment, "text")? else { return Ok(out) };
    let mut best: Option<(f64, String, String, String)> = None;
    for other in p.ordered_children("text", &text, "segment")? {
        if other == segment || p.is_tombstoned(&other)? || p.field_str(&other, "parent")?.is_some() {
            continue;
        }
        let tier = p.field_str(&other, "tier")?.unwrap_or_default();
        if tier_role(project, &tier)?.as_deref() != Some("translation") {
            continue;
        }
        let (Some(a), Some(b)) = (p.field_num(&other, "start")?, p.field_num(&other, "end")?) else { continue };
        let overlap = end.min(b) - start.max(a);
        let content = p.field_str(&other, "content")?.unwrap_or_default();
        if overlap > 0.0 && !content.trim().is_empty() && best.as_ref().is_none_or(|(o, ..)| overlap > *o) {
            best = Some((overlap, other, tier, content));
        }
    }
    if let Some((_, id, tier, content)) = best {
        out.push((id, p.field_text(&tier, "language")?, content));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::bcp47;

    #[test]
    fn tags_are_what_flex_looks_up() {
        for (code, tag) in [("tur", "tr"), ("eng", "en"), ("nhn", "nhn"), ("tur-Latn", "tr-Latn"), ("en", "en"), ("stan1293", "qaa-x-stan1293")] {
            assert_eq!(bcp47(code), tag);
        }
    }
}
