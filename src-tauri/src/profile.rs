//! Profils de compression FFmpeg : modèle, validation stricte, arguments libres (`extraArgs`)
//! et traduction profil -> arguments FFmpeg (source de vérité = backend, cf. PLAN/V3.md §3 et T10).
//!
//! Sécurité : le frontend n'est jamais digne de confiance. Tout profil reçu est revalidé ici ;
//! `extraArgs` est découpé SANS shell (aucun `cmd /c`, aucun `sh -c`) et filtré par des garde-fous
//! qui interdisent notamment toute écriture de fichier supplémentaire.

use crate::state::HardwareInfo;
use serde::{Deserialize, Serialize};

pub const MAX_PROFILE_NAME_CHARS: usize = 40;
pub const MAX_EXTRA_ARGS_CHARS: usize = 500;
pub const ALLOWED_MAX_WIDTHS: [u32; 4] = [0, 480, 1280, 1920];
pub const MIN_CRF: u32 = 18;
pub const MAX_CRF: u32 = 34;
/// Écart appliqué à la qualité des encodeurs matériels (NVENC `cq`, QSV `global_quality`, AMF `qp`).
pub const HW_QUALITY_OFFSET: u32 = 3;

const PROFILE_ERROR_PREFIX: &str = "Profil invalide : ";

/// Options FFmpeg interdites pour des raisons de sécurité (écriture/lecture de fichiers,
/// changement des entrées/sorties ou du suivi de progression).
const FORBIDDEN_SECURITY_OPTIONS: &[&str] = &[
    "i",
    "y",
    "n",
    "progress",
    "nostdin",
    "f",
    "map",
    "filter_complex",
    "filter_complex_script",
    "lavfi",
    "filter_script",
    "passlogfile",
    "pass",
    "report",
    "protocol_whitelist",
    "vstats",
    "vstats_file",
    "sdp_file",
    "attach",
    "dump_attachment",
    "fpre",
    "pre",
];

/// Options déjà gérées par le profil (le formulaire propose un réglage dédié).
const FORBIDDEN_MANAGED_OPTIONS: &[&str] = &[
    "vf",
    "filter",
    "c",
    "codec",
    "vcodec",
    "acodec",
    "crf",
    "preset",
    "b",
    "vb",
    "ab",
    "cq",
    "qp",
    "qp_i",
    "qp_p",
    "global_quality",
    "q",
    "qscale",
    "tag",
    "ac",
    "pix_fmt",
    "movflags",
    "map_metadata",
    "hwaccel",
];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompressionProfile {
    pub id: String,
    pub name: String,
    /// `"h264"` | `"hevc"`
    pub codec: String,
    /// `0` (résolution d'origine) | `480` | `1280` | `1920`
    pub max_width: u32,
    /// 18..=34
    pub crf: u32,
    /// `"fast"` | `"medium"` | `"slow"`
    pub preset: String,
    /// `"auto"` | `"aac128"` | `"aac192"`
    pub audio: String,
    /// `"auto"` (GPU si disponible) | `"cpu"` (libx264 / libx265 forcé)
    pub encoder: String,
    #[serde(default)]
    pub extra_args: String,
}

fn invalid(detail: impl AsRef<str>) -> String {
    format!("{}{}", PROFILE_ERROR_PREFIX, detail.as_ref())
}

impl CompressionProfile {
    pub fn is_hevc(&self) -> bool {
        self.codec == "hevc"
    }

    /// Validation complète (nom inclus) — utilisée avant toute compression.
    pub fn validate(&self) -> Result<(), String> {
        let name = self.name.trim();
        if name.is_empty() {
            return Err(invalid("le nom du profil est obligatoire."));
        }
        if name.chars().count() > MAX_PROFILE_NAME_CHARS {
            return Err(invalid(format!(
                "le nom ne doit pas dépasser {} caractères.",
                MAX_PROFILE_NAME_CHARS
            )));
        }
        if name.chars().any(|c| c.is_control()) {
            return Err(invalid("le nom contient des caractères de contrôle."));
        }
        self.validate_settings()
    }

    /// Validation des réglages (tout sauf le nom) — suffisante pour l'aperçu de commande,
    /// afin que le dialogue puisse afficher un aperçu pendant la saisie du nom.
    pub fn validate_settings(&self) -> Result<(), String> {
        if !matches!(self.codec.as_str(), "h264" | "hevc") {
            return Err(invalid(format!(
                "codec « {} » non pris en charge (attendu : h264 ou hevc).",
                self.codec
            )));
        }
        if !ALLOWED_MAX_WIDTHS.contains(&self.max_width) {
            return Err(invalid(format!(
                "largeur maximale {} non prise en charge (attendu : 0, 480, 1280 ou 1920).",
                self.max_width
            )));
        }
        if !(MIN_CRF..=MAX_CRF).contains(&self.crf) {
            return Err(invalid(format!(
                "la qualité (CRF) doit être comprise entre {} et {} (reçu : {}).",
                MIN_CRF, MAX_CRF, self.crf
            )));
        }
        if !matches!(self.preset.as_str(), "fast" | "medium" | "slow") {
            return Err(invalid(format!(
                "vitesse « {} » non prise en charge (attendu : fast, medium ou slow).",
                self.preset
            )));
        }
        if !matches!(self.audio.as_str(), "auto" | "aac128" | "aac192") {
            return Err(invalid(format!(
                "audio « {} » non pris en charge (attendu : auto, aac128 ou aac192).",
                self.audio
            )));
        }
        if !matches!(self.encoder.as_str(), "auto" | "cpu") {
            return Err(invalid(format!(
                "encodeur « {} » non pris en charge (attendu : auto ou cpu).",
                self.encoder
            )));
        }
        parse_extra_args(&self.extra_args)
            .map(|_| ())
            .map_err(|e| invalid(format!("arguments FFmpeg supplémentaires : {}", e)))
    }

    /// Libellé de largeur pour les logs : `1280 px` ou `résolution d'origine`.
    pub fn width_label(&self) -> String {
        if self.max_width == 0 {
            "résolution d'origine".to_string()
        } else {
            format!("{} px", self.max_width)
        }
    }

    /// Ligne de log : `Profil : <nom> — <codec>, <largeur>, CRF <n>, <preset>, encodeur <x>`.
    pub fn log_summary(&self, resolved_encoder: &str) -> String {
        format!(
            "Profil : {} — {}, {}, CRF {}, {}, encodeur {}",
            self.name.trim(),
            self.codec,
            self.width_label(),
            self.crf,
            self.preset,
            resolved_encoder
        )
    }
}

// ---------------------------------------------------------------------------
// Arguments libres (D6)
// ---------------------------------------------------------------------------

/// Découpe une chaîne en arguments, style shell simplifié mais SANS shell :
/// espaces = séparateurs ; `"…"` et `'…'` regroupent (les guillemets sont retirés, pas d'échappement
/// par `\` — le backslash est de toute façon refusé par les garde-fous).
pub fn tokenize_extra_args(input: &str) -> Result<Vec<String>, String> {
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut in_token = false;
    let mut quote: Option<char> = None;

    for ch in input.chars() {
        match quote {
            Some(q) => {
                if ch == q {
                    quote = None;
                } else {
                    current.push(ch);
                }
            }
            None => {
                if ch == '"' || ch == '\'' {
                    quote = Some(ch);
                    in_token = true;
                } else if ch.is_whitespace() {
                    if in_token {
                        tokens.push(std::mem::take(&mut current));
                        in_token = false;
                    }
                } else {
                    current.push(ch);
                    in_token = true;
                }
            }
        }
    }

    if quote.is_some() {
        return Err("guillemet non fermé.".to_string());
    }
    if in_token {
        tokens.push(current);
    }
    Ok(tokens)
}

/// Nom de base d'une option : `-c:v` -> `c`, `--Preset` -> `preset`, `-b:a:0` -> `b`.
fn option_base_name(token: &str) -> String {
    let trimmed = token.trim_start_matches('-');
    trimmed
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Un jeton est une option s'il commence par `-` suivi d'une lettre (`-1`, `-.5` sont des valeurs).
fn is_option_token(token: &str) -> bool {
    let mut chars = token.chars();
    chars.next() == Some('-')
        && chars
            .next()
            .map_or(false, |c| c.is_ascii_alphabetic() || c == '-')
}

/// `schéma:reste` ou lecteur Windows `C:…` (`pipe:1`, `file:x`, `C:foo`) — jamais autorisé.
/// Les filtres (`scale=1:2`) ne correspondent pas car `=` précède le `:`.
fn looks_like_protocol_or_drive(token: &str) -> bool {
    match token.find(':') {
        Some(idx) if idx > 0 => {
            let scheme = &token[..idx];
            scheme.chars().next().map_or(false, |c| c.is_ascii_alphabetic())
                && scheme
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
        }
        _ => false,
    }
}

/// Jeton ressemblant à un nom de fichier (`sortie.mp4`) : il serait pris par FFmpeg comme
/// fichier de sortie supplémentaire. Les nombres (`29.97`) et les `clé=valeur` sont épargnés.
fn looks_like_file_name(token: &str) -> bool {
    if token.contains('=') {
        return false;
    }
    match token.rfind('.') {
        Some(idx) if idx > 0 => {
            let ext = &token[idx + 1..];
            (2..=5).contains(&ext.len())
                && ext.chars().next().map_or(false, |c| c.is_ascii_alphabetic())
                && ext.chars().all(|c| c.is_ascii_alphanumeric())
        }
        _ => false,
    }
}

/// Découpe et valide `extraArgs` ; retourne les jetons prêts à être passés à FFmpeg.
/// Les messages d'erreur (en français) ne portent pas le préfixe « Profil invalide : ».
pub fn parse_extra_args(raw: &str) -> Result<Vec<String>, String> {
    if raw.chars().count() > MAX_EXTRA_ARGS_CHARS {
        return Err(format!(
            "{} caractères maximum.",
            MAX_EXTRA_ARGS_CHARS
        ));
    }
    if raw.chars().any(|c| c.is_control()) {
        return Err("caractères de contrôle interdits (retours à la ligne, tabulations…).".to_string());
    }
    if raw.trim().is_empty() {
        return Ok(Vec::new());
    }

    let tokens = tokenize_extra_args(raw)?;
    let first = tokens.first().ok_or_else(|| "aucun argument.".to_string())?;
    if !first.starts_with('-') {
        return Err(format!(
            "le premier argument doit commencer par « - » (reçu : « {} »).",
            first
        ));
    }

    let mut previous_was_value = false;
    for token in &tokens {
        if token.is_empty() {
            return Err("argument vide interdit.".to_string());
        }
        if token.contains('\\') || token.contains('/') {
            return Err(format!(
                "« {} » contient « \\ » ou « / » : les chemins de fichiers sont interdits.",
                token
            ));
        }
        if token == "-" {
            return Err("« - » (entrée/sortie standard) est interdit.".to_string());
        }

        if is_option_token(token) {
            let base = option_base_name(token);
            if FORBIDDEN_SECURITY_OPTIONS.contains(&base.as_str()) {
                return Err(format!(
                    "l'option « {} » est interdite pour des raisons de sécurité.",
                    token
                ));
            }
            if FORBIDDEN_MANAGED_OPTIONS.contains(&base.as_str()) {
                return Err(format!(
                    "l'option « {} » est déjà gérée par le profil : utilisez les réglages du profil.",
                    token
                ));
            }
            previous_was_value = false;
        } else {
            if !token.starts_with('-') {
                if previous_was_value {
                    return Err(format!(
                        "argument inattendu « {} » (valeur sans option).",
                        token
                    ));
                }
                if looks_like_protocol_or_drive(token) {
                    return Err(format!(
                        "« {} » ressemble à une URL, un protocole ou un chemin de fichier : interdit.",
                        token
                    ));
                }
                if looks_like_file_name(token) {
                    return Err(format!(
                        "« {} » ressemble à un nom de fichier : l'écriture de fichiers supplémentaires est interdite.",
                        token
                    ));
                }
            }
            previous_was_value = true;
        }
    }

    Ok(tokens)
}

// ---------------------------------------------------------------------------
// Résolution de l'encodeur et construction des arguments
// ---------------------------------------------------------------------------

fn encoder_matches_codec(encoder: &str, hevc: bool) -> bool {
    if hevc {
        matches!(encoder, "hevc_nvenc" | "hevc_qsv" | "hevc_amf" | "libx265")
    } else {
        matches!(encoder, "h264_nvenc" | "h264_qsv" | "h264_amf" | "libx264")
    }
}

/// Encodeur effectif : `cpu` => `libx264`/`libx265` ; `auto` => encodeur matériel détecté pour le
/// codec (`hw_encoder_for_codec`), avec repli CPU si la valeur n'est pas cohérente avec le codec.
pub fn resolve_encoder_name(profile: &CompressionProfile, hw_encoder_for_codec: &str) -> String {
    let hevc = profile.is_hevc();
    let cpu = if hevc { "libx265" } else { "libx264" };
    if profile.encoder == "cpu" {
        return cpu.to_string();
    }
    if encoder_matches_codec(hw_encoder_for_codec, hevc) {
        hw_encoder_for_codec.to_string()
    } else {
        cpu.to_string()
    }
}

/// Encodeur effectif à partir d'un instantané matériel (copie, aucun verrou conservé).
pub fn resolve_encoder(profile: &CompressionProfile, hw: &HardwareInfo) -> String {
    let detected = if profile.is_hevc() {
        &hw.hw_encoder_hevc
    } else {
        &hw.hw_encoder
    };
    resolve_encoder_name(profile, detected)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EncoderFamily {
    Nvenc,
    Qsv,
    Amf,
    Cpu,
}

fn encoder_family(encoder: &str) -> EncoderFamily {
    if encoder.ends_with("_nvenc") {
        EncoderFamily::Nvenc
    } else if encoder.ends_with("_qsv") {
        EncoderFamily::Qsv
    } else if encoder.ends_with("_amf") {
        EncoderFamily::Amf
    } else {
        EncoderFamily::Cpu
    }
}

/// Table de vitesse (PLAN/V3.md §3). `preset` doit être validé au préalable.
fn encoder_preset(family: EncoderFamily, preset: &str) -> &'static str {
    match (family, preset) {
        (EncoderFamily::Cpu, "fast") => "fast",
        (EncoderFamily::Cpu, "medium") => "medium",
        (EncoderFamily::Cpu, _) => "slow",
        (EncoderFamily::Nvenc, "fast") => "p4",
        (EncoderFamily::Nvenc, "medium") => "p5",
        (EncoderFamily::Nvenc, _) => "p6",
        (EncoderFamily::Qsv, "fast") => "faster",
        (EncoderFamily::Qsv, "medium") => "medium",
        (EncoderFamily::Qsv, _) => "slow",
        (EncoderFamily::Amf, "fast") => "speed",
        (EncoderFamily::Amf, "medium") => "balanced",
        (EncoderFamily::Amf, _) => "quality",
    }
}

fn s(value: &str) -> String {
    value.to_string()
}

/// Construit les arguments FFmpeg d'un profil (PLAN/V3.md §3).
///
/// * `hw_encoder_for_codec` : encodeur matériel détecté pour le codec du profil (`state`), ignoré si
///   `profile.encoder == "cpu"`.
/// * `copy_audio` : résultat de `can_passthrough_audio` (utilisé quand `audio == "auto"`).
///
/// Retourne `(args, enc_preset, enc_quality)`. Revalide le profil (hors nom) et les `extraArgs`.
pub fn build_ffmpeg_args_from_profile(
    input_path: &str,
    temp_path: &str,
    profile: &CompressionProfile,
    hw_encoder_for_codec: &str,
    copy_audio: bool,
) -> Result<(Vec<String>, String, String), String> {
    profile.validate_settings()?;
    let extra_args = parse_extra_args(&profile.extra_args)
        .map_err(|e| invalid(format!("arguments FFmpeg supplémentaires : {}", e)))?;

    let encoder = resolve_encoder_name(profile, hw_encoder_for_codec);
    let family = encoder_family(&encoder);
    let enc_preset = encoder_preset(family, &profile.preset).to_string();
    let quality_value = if family == EncoderFamily::Cpu {
        profile.crf
    } else {
        profile.crf + HW_QUALITY_OFFSET
    };
    let enc_quality = quality_value.to_string();

    let vf_filter = if profile.max_width > 0 {
        format!(
            "scale='min({},iw)':-2,format=yuv420p",
            profile.max_width
        )
    } else {
        "format=yuv420p".to_string()
    };

    let mut args: Vec<String> = Vec::new();
    if family == EncoderFamily::Nvenc {
        args.extend([s("-hwaccel"), s("auto")]);
    }
    args.extend([s("-i"), s(input_path)]);
    args.extend([s("-vf"), vf_filter, s("-c:v"), encoder.clone()]);

    match family {
        EncoderFamily::Nvenc => args.extend([
            s("-preset"),
            enc_preset.clone(),
            s("-tune"),
            s("hq"),
            s("-rc"),
            s("vbr"),
            s("-cq"),
            enc_quality.clone(),
            s("-b:v"),
            s("0"),
            s("-multipass"),
            s("qres"),
            s("-spatial-aq"),
            s("1"),
            s("-temporal-aq"),
            s("1"),
        ]),
        EncoderFamily::Qsv => args.extend([
            s("-preset"),
            enc_preset.clone(),
            s("-global_quality"),
            enc_quality.clone(),
        ]),
        EncoderFamily::Amf => args.extend([
            s("-quality"),
            enc_preset.clone(),
            s("-qp_i"),
            enc_quality.clone(),
            s("-qp_p"),
            enc_quality.clone(),
        ]),
        EncoderFamily::Cpu => args.extend([
            s("-preset"),
            enc_preset.clone(),
            s("-crf"),
            enc_quality.clone(),
            s("-threads"),
            s("0"),
        ]),
    }

    if profile.is_hevc() {
        args.extend([s("-tag:v"), s("hvc1")]);
    }

    match profile.audio.as_str() {
        "aac128" => args.extend([s("-ac"), s("2"), s("-c:a"), s("aac"), s("-b:a"), s("128k")]),
        "aac192" => args.extend([s("-ac"), s("2"), s("-c:a"), s("aac"), s("-b:a"), s("192k")]),
        _ => {
            if copy_audio {
                args.extend([s("-c:a"), s("copy")]);
            } else {
                args.extend([s("-ac"), s("2"), s("-c:a"), s("aac"), s("-b:a"), s("128k")]);
            }
        }
    }

    args.extend([
        s("-map_metadata"),
        s("0"),
        s("-pix_fmt"),
        s("yuv420p"),
        s("-movflags"),
        s("+faststart"),
        s("-progress"),
        s("pipe:2"),
        s("-y"),
    ]);

    args.extend(extra_args);
    args.push(s(temp_path));

    Ok((args, enc_preset, enc_quality))
}

/// Met un argument entre guillemets doubles pour l'affichage (aperçu de commande) si nécessaire.
pub fn quote_arg_for_display(arg: &str) -> String {
    let needs_quotes = arg.is_empty()
        || arg
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '\'' | '"' | '(' | ')' | ',' | ';' | '&' | '|' | '<' | '>' | '^' | '%'));
    if needs_quotes {
        format!("\"{}\"", arg.replace('"', "\\\""))
    } else {
        arg.to_string()
    }
}

/// Aperçu textuel de la commande : `ffmpeg <args…>` (affichage uniquement, jamais exécuté via un shell).
pub fn format_command_preview(args: &[String]) -> String {
    let mut parts: Vec<String> = vec!["ffmpeg".to_string()];
    parts.extend(args.iter().map(|a| quote_arg_for_display(a)));
    parts.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(codec: &str, preset: &str, crf: u32) -> CompressionProfile {
        CompressionProfile {
            id: "p_test".to_string(),
            name: "Test".to_string(),
            codec: codec.to_string(),
            max_width: 1280,
            crf,
            preset: preset.to_string(),
            audio: "auto".to_string(),
            encoder: "auto".to_string(),
            extra_args: String::new(),
        }
    }

    fn build(p: &CompressionProfile, hw: &str, copy: bool) -> (Vec<String>, String, String) {
        build_ffmpeg_args_from_profile("in.mp4", "out.tmp.mp4", p, hw, copy).unwrap()
    }

    fn has_pair(args: &[String], key: &str, value: &str) -> bool {
        args.windows(2).any(|w| w[0] == key && w[1] == value)
    }

    #[test]
    fn full_mapping_codec_encoder_preset() {
        // (codec, encodeur, [preset fast, medium, slow], clé qualité, décalage qualité)
        let cases: Vec<(&str, &str, [&str; 3], &str, u32)> = vec![
            ("h264", "libx264", ["fast", "medium", "slow"], "-crf", 0),
            ("h264", "h264_nvenc", ["p4", "p5", "p6"], "-cq", 3),
            ("h264", "h264_qsv", ["faster", "medium", "slow"], "-global_quality", 3),
            ("h264", "h264_amf", ["speed", "balanced", "quality"], "-qp_i", 3),
            ("hevc", "libx265", ["fast", "medium", "slow"], "-crf", 0),
            ("hevc", "hevc_nvenc", ["p4", "p5", "p6"], "-cq", 3),
            ("hevc", "hevc_qsv", ["faster", "medium", "slow"], "-global_quality", 3),
            ("hevc", "hevc_amf", ["speed", "balanced", "quality"], "-qp_i", 3),
        ];

        for (codec, encoder, presets, quality_key, offset) in cases {
            for (preset_name, expected_preset) in ["fast", "medium", "slow"].iter().zip(presets) {
                for crf in [18u32, 23, 34] {
                    let p = profile(codec, preset_name, crf);
                    let (args, enc_preset, enc_quality) = build(&p, encoder, false);
                    let ctx = format!("{} {} {} crf={}", codec, encoder, preset_name, crf);
                    assert_eq!(enc_preset, expected_preset, "{}", ctx);
                    assert_eq!(enc_quality, (crf + offset).to_string(), "{}", ctx);
                    assert!(has_pair(&args, "-c:v", encoder), "{}", ctx);
                    assert!(has_pair(&args, quality_key, &enc_quality), "{}", ctx);
                    let preset_key = if encoder.ends_with("_amf") { "-quality" } else { "-preset" };
                    assert!(has_pair(&args, preset_key, expected_preset), "{}", ctx);
                    if encoder.ends_with("_amf") {
                        assert!(has_pair(&args, "-qp_p", &enc_quality), "{}", ctx);
                    }
                }
            }
        }
    }

    #[test]
    fn encoder_specific_flags_are_preserved() {
        let (nv, _, _) = build(&profile("h264", "fast", 23), "h264_nvenc", false);
        for (k, v) in [
            ("-tune", "hq"),
            ("-rc", "vbr"),
            ("-b:v", "0"),
            ("-multipass", "qres"),
            ("-spatial-aq", "1"),
            ("-temporal-aq", "1"),
        ] {
            assert!(has_pair(&nv, k, v), "{} {}", k, v);
        }
        let (cpu, _, _) = build(&profile("h264", "fast", 23), "libx264", false);
        assert!(has_pair(&cpu, "-threads", "0"));
        let (cpu265, _, _) = build(&profile("hevc", "fast", 23), "libx265", false);
        assert!(has_pair(&cpu265, "-threads", "0"));
    }

    #[test]
    fn max_width_scale_filter() {
        let mut p = profile("h264", "fast", 23);
        for (w, expected) in [
            (480, "scale='min(480,iw)':-2,format=yuv420p"),
            (1280, "scale='min(1280,iw)':-2,format=yuv420p"),
            (1920, "scale='min(1920,iw)':-2,format=yuv420p"),
            (0, "format=yuv420p"),
        ] {
            p.max_width = w;
            let (args, _, _) = build(&p, "libx264", false);
            assert!(has_pair(&args, "-vf", expected), "width {}", w);
        }
    }

    #[test]
    fn hvc1_tag_only_for_hevc() {
        for enc in ["libx264", "h264_nvenc", "h264_qsv", "h264_amf"] {
            let (args, _, _) = build(&profile("h264", "fast", 23), enc, false);
            assert!(!args.contains(&"-tag:v".to_string()), "{}", enc);
            assert!(!args.contains(&"hvc1".to_string()), "{}", enc);
        }
        for enc in ["libx265", "hevc_nvenc", "hevc_qsv", "hevc_amf"] {
            let (args, _, _) = build(&profile("hevc", "fast", 23), enc, false);
            assert!(has_pair(&args, "-tag:v", "hvc1"), "{}", enc);
        }
    }

    #[test]
    fn hwaccel_only_for_nvenc_and_before_input() {
        for enc in ["libx264", "h264_qsv", "h264_amf"] {
            let (args, _, _) = build(&profile("h264", "fast", 23), enc, false);
            assert!(!args.contains(&"-hwaccel".to_string()), "{}", enc);
            assert_eq!(args[0], "-i");
        }
        for (codec, enc) in [("h264", "h264_nvenc"), ("hevc", "hevc_nvenc")] {
            let (args, _, _) = build(&profile(codec, "fast", 23), enc, false);
            assert_eq!(&args[0..4], &["-hwaccel", "auto", "-i", "in.mp4"]);
        }
    }

    #[test]
    fn audio_modes() {
        let mut p = profile("h264", "fast", 23);

        p.audio = "auto".to_string();
        let (copy, _, _) = build(&p, "libx264", true);
        assert!(has_pair(&copy, "-c:a", "copy"));
        assert!(!copy.contains(&"-b:a".to_string()));
        let (reenc, _, _) = build(&p, "libx264", false);
        assert!(has_pair(&reenc, "-c:a", "aac"));
        assert!(has_pair(&reenc, "-b:a", "128k"));
        assert!(has_pair(&reenc, "-ac", "2"));

        p.audio = "aac128".to_string();
        let (a128, _, _) = build(&p, "libx264", true); // passthrough possible mais ignoré
        assert!(has_pair(&a128, "-b:a", "128k"));
        assert!(!a128.contains(&"copy".to_string()));

        p.audio = "aac192".to_string();
        let (a192, _, _) = build(&p, "libx264", true);
        assert!(has_pair(&a192, "-b:a", "192k"));
        assert!(has_pair(&a192, "-c:a", "aac"));
        assert!(!a192.contains(&"copy".to_string()));
    }

    #[test]
    fn cpu_encoder_forces_software_even_with_gpu() {
        let mut p = profile("h264", "medium", 23);
        p.encoder = "cpu".to_string();
        let (args, preset, quality) = build(&p, "h264_nvenc", false);
        assert!(has_pair(&args, "-c:v", "libx264"));
        assert!(!args.contains(&"-hwaccel".to_string()));
        assert_eq!(preset, "medium");
        assert_eq!(quality, "23"); // CRF direct, pas de +3

        let mut h = profile("hevc", "slow", 28);
        h.encoder = "cpu".to_string();
        let (hargs, hpreset, hquality) = build(&h, "hevc_nvenc", false);
        assert!(has_pair(&hargs, "-c:v", "libx265"));
        assert!(has_pair(&hargs, "-tag:v", "hvc1"));
        assert_eq!(hpreset, "slow");
        assert_eq!(hquality, "28");
    }

    #[test]
    fn auto_encoder_with_incoherent_hw_value_falls_back_to_cpu() {
        let p = profile("h264", "fast", 23);
        assert_eq!(resolve_encoder_name(&p, "hevc_nvenc"), "libx264");
        assert_eq!(resolve_encoder_name(&p, "nonsense"), "libx264");
        let h = profile("hevc", "fast", 23);
        assert_eq!(resolve_encoder_name(&h, "h264_qsv"), "libx265");
    }

    #[test]
    fn common_flags_and_output_order() {
        let mut p = profile("h264", "fast", 23);
        p.extra_args = "-r 30".to_string();
        let (args, _, _) = build(&p, "libx264", false);
        assert!(has_pair(&args, "-map_metadata", "0"));
        assert!(has_pair(&args, "-pix_fmt", "yuv420p"));
        assert!(has_pair(&args, "-movflags", "+faststart"));
        assert!(has_pair(&args, "-progress", "pipe:2"));
        let y = args.iter().position(|a| a == "-y").unwrap();
        // extraArgs après les arguments générés et avant le chemin de sortie
        assert_eq!(&args[y + 1..], &["-r", "30", "out.tmp.mp4"]);
        assert_eq!(args.last().unwrap(), "out.tmp.mp4");
        // l'entrée n'apparaît qu'une fois
        assert_eq!(args.iter().filter(|a| *a == "in.mp4").count(), 1);
    }

    #[test]
    fn validation_rejects_each_invalid_field() {
        let ok = profile("h264", "fast", 23);
        assert!(ok.validate().is_ok());

        let mut p = ok.clone();
        p.name = "   ".to_string();
        let err = p.validate().unwrap_err();
        assert!(err.starts_with("Profil invalide : "), "{}", err);
        p.name = "x".repeat(41);
        assert!(p.validate().is_err());
        p.name = "x".repeat(40);
        assert!(p.validate().is_ok());
        p.name = "a\nb".to_string();
        assert!(p.validate().is_err());

        let mut p = ok.clone();
        p.codec = "vp9".to_string();
        assert!(p.validate().unwrap_err().contains("codec"));
        p.codec = "H264".to_string();
        assert!(p.validate().is_err());

        for w in [1u32, 479, 720, 1080, 3840] {
            let mut p = ok.clone();
            p.max_width = w;
            assert!(p.validate().unwrap_err().contains("largeur"), "{}", w);
        }
        for w in ALLOWED_MAX_WIDTHS {
            let mut p = ok.clone();
            p.max_width = w;
            assert!(p.validate().is_ok(), "{}", w);
        }

        for crf in [0u32, 17, 35, 100] {
            let mut p = ok.clone();
            p.crf = crf;
            assert!(p.validate().unwrap_err().contains("CRF"), "{}", crf);
        }
        for crf in [18u32, 34] {
            let mut p = ok.clone();
            p.crf = crf;
            assert!(p.validate().is_ok(), "{}", crf);
        }

        let mut p = ok.clone();
        p.preset = "veryslow".to_string();
        assert!(p.validate().unwrap_err().contains("vitesse"));

        let mut p = ok.clone();
        p.audio = "mp3".to_string();
        assert!(p.validate().unwrap_err().contains("audio"));

        let mut p = ok.clone();
        p.encoder = "gpu".to_string();
        assert!(p.validate().unwrap_err().contains("encodeur"));

        let mut p = ok.clone();
        p.extra_args = format!("-r {}", "1".repeat(500));
        assert!(p.validate().unwrap_err().contains("500"));
    }

    #[test]
    fn settings_validation_ignores_name_but_build_still_validates() {
        let mut p = profile("h264", "fast", 23);
        p.name = String::new();
        assert!(p.validate_settings().is_ok());
        assert!(p.validate().is_err());

        let mut bad = profile("h264", "fast", 99);
        bad.name = "ok".to_string();
        assert!(build_ffmpeg_args_from_profile("a", "b", &bad, "libx264", false).is_err());
    }

    #[test]
    fn profile_deserializes_from_camel_case_json() {
        let json = r#"{"id":"p_1","name":"Équilibré","codec":"hevc","maxWidth":1280,"crf":25,
            "preset":"fast","audio":"auto","encoder":"auto","extraArgs":"-r 30"}"#;
        let p: CompressionProfile = serde_json::from_str(json).unwrap();
        assert_eq!(p.max_width, 1280);
        assert_eq!(p.extra_args, "-r 30");
        assert!(p.validate().is_ok());

        // extraArgs absent => ""
        let json = r#"{"id":"p_1","name":"N","codec":"h264","maxWidth":0,"crf":23,
            "preset":"slow","audio":"aac192","encoder":"cpu"}"#;
        let p: CompressionProfile = serde_json::from_str(json).unwrap();
        assert_eq!(p.extra_args, "");
    }

    #[test]
    fn extra_args_valid_are_accepted() {
        assert_eq!(parse_extra_args("").unwrap(), Vec::<String>::new());
        assert_eq!(parse_extra_args("   ").unwrap(), Vec::<String>::new());
        assert_eq!(parse_extra_args("-r 30").unwrap(), vec!["-r", "30"]);
        assert_eq!(
            parse_extra_args("-r 29.97 -g 60 -bf 2").unwrap(),
            vec!["-r", "29.97", "-g", "60", "-bf", "2"]
        );
        assert_eq!(
            parse_extra_args("-metadata title=\"Mon film 2024\" -an").unwrap(),
            vec!["-metadata", "title=Mon film 2024", "-an"]
        );
        assert_eq!(
            parse_extra_args("-af 'volume=1.5' -ss 00:00:05").unwrap(),
            vec!["-af", "volume=1.5", "-ss", "00:00:05"]
        );
        assert_eq!(
            parse_extra_args("-x264-params keyint=60:min-keyint=30").unwrap(),
            vec!["-x264-params", "keyint=60:min-keyint=30"]
        );
        assert_eq!(
            parse_extra_args("-metadata:s:a:0 language=fra").unwrap(),
            vec!["-metadata:s:a:0", "language=fra"]
        );
        // valeur négative : pas une option
        assert!(parse_extra_args("-af volume=-3dB").is_ok());
        assert!(parse_extra_args("-map_chapters -1").is_ok());
    }

    #[test]
    fn extra_args_forbidden_options_are_rejected() {
        for opt in [
            "-i x", "-y", "-n", "-progress x", "-nostdin", "-f null", "-map 0", "-filter_complex x",
            "-filter_script x", "-passlogfile x", "-report", "-protocol_whitelist x", "-lavfi x",
            "-pass 1", "-vstats_file x", "-attach x",
        ] {
            let err = parse_extra_args(opt).unwrap_err();
            assert!(
                err.contains("interdit"),
                "« {} » aurait dû être refusé pour sécurité : {}",
                opt,
                err
            );
        }
        // variantes : double tiret, casse, spécificateur de flux
        assert!(parse_extra_args("--map 0").is_err());
        assert!(parse_extra_args("-MAP 0").is_err());
        assert!(parse_extra_args("-i:v x").is_err());
    }

    #[test]
    fn extra_args_options_managed_by_profile_are_rejected() {
        for opt in [
            "-vf scale=1:2", "-c:v libx264", "-crf 20", "-preset slow", "-b:v 1M", "-cq 20",
            "-tag:v hvc1", "-c:a copy", "-b:a 96k", "-codec copy", "-vcodec libx264", "-acodec aac",
            "-qp 20", "-global_quality 20", "-pix_fmt yuv420p", "-movflags faststart",
            "-map_metadata -1", "-hwaccel cuda", "-ac 1", "-filter:v x", "-q:v 3",
        ] {
            let err = parse_extra_args(opt).unwrap_err();
            assert!(
                err.contains("utilisez les réglages du profil"),
                "« {} » : {}",
                opt,
                err
            );
        }
    }

    #[test]
    fn extra_args_paths_protocols_and_files_are_rejected() {
        for bad in [
            "-metadata title=C:\\x",
            "-metadata title=a/b",
            "-r 30 C:\\Windows\\x.mp4",
            "-an out/file",
            "-an ..\\x",
            "-an C:foo",
            "-an pipe:1",
            "-an file:out",
            "-an https://evil.example/x",
            "-an extra.mp4",
            "-an extra.mkv",
            "-r 30 stray",
            "-an -",
            "-metadata title=\"a\\b\"",
        ] {
            assert!(parse_extra_args(bad).is_err(), "« {} » aurait dû être refusé", bad);
        }
    }

    #[test]
    fn extra_args_structure_errors() {
        assert!(parse_extra_args("30").unwrap_err().contains("commencer par"));
        assert!(parse_extra_args("r 30").is_err());
        assert!(parse_extra_args("-metadata title=\"oops").unwrap_err().contains("guillemet"));
        assert!(parse_extra_args("-metadata title=''x'").is_err());
        assert!(parse_extra_args("-an \"\"").unwrap_err().contains("vide"));
    }

    #[test]
    fn extra_args_control_characters_are_rejected() {
        for bad in ["-r 30\n-an", "-r\t30", "-r 30\0", "-r 30\r", "-r 30\u{7f}"] {
            let err = parse_extra_args(bad).unwrap_err();
            assert!(err.contains("contrôle"), "{:?} : {}", bad, err);
        }
    }

    #[test]
    fn extra_args_length_limit() {
        let exactly = format!("-metadata t={}", "a".repeat(MAX_EXTRA_ARGS_CHARS - 12));
        assert_eq!(exactly.chars().count(), MAX_EXTRA_ARGS_CHARS);
        assert!(parse_extra_args(&exactly).is_ok());
        let too_long = format!("{}a", exactly);
        assert!(parse_extra_args(&too_long).unwrap_err().contains("500"));
    }

    #[test]
    fn extra_args_are_passed_as_separate_tokens_without_shell() {
        // Les métacaractères shell restent des données dans un jeton unique : aucun shell n'est invoqué.
        let tokens = parse_extra_args("-metadata comment=\"a && b | c > d $HOME %PATH%\"").unwrap();
        assert_eq!(tokens, vec!["-metadata", "comment=a && b | c > d $HOME %PATH%"]);

        let mut p = profile("h264", "fast", 23);
        p.extra_args = "-metadata comment=\"a && b\"".to_string();
        let (args, _, _) = build(&p, "libx264", false);
        assert!(args.contains(&"comment=a && b".to_string()));
        // Ni cmd.exe ni sh dans les arguments générés
        assert!(!args.iter().any(|a| a == "cmd" || a == "/c" || a == "sh" || a == "-c"));
    }

    #[test]
    fn invalid_extra_args_make_profile_invalid_with_french_prefix() {
        let mut p = profile("h264", "fast", 23);
        p.extra_args = "-vf scale=1:2".to_string();
        let err = p.validate().unwrap_err();
        assert!(err.starts_with("Profil invalide : arguments FFmpeg supplémentaires :"), "{}", err);
        assert!(build_ffmpeg_args_from_profile("a", "b", &p, "libx264", false).is_err());
    }

    #[test]
    fn resolve_encoder_uses_hardware_snapshot() {
        let hw = HardwareInfo {
            hw_encoder: "h264_qsv".to_string(),
            hw_encoder_hevc: "hevc_amf".to_string(),
            gpu_name: None,
            is_rtx: false,
        };
        assert_eq!(resolve_encoder(&profile("h264", "fast", 23), &hw), "h264_qsv");
        assert_eq!(resolve_encoder(&profile("hevc", "fast", 23), &hw), "hevc_amf");
        let mut cpu = profile("hevc", "fast", 23);
        cpu.encoder = "cpu".to_string();
        assert_eq!(resolve_encoder(&cpu, &hw), "libx265");
    }

    #[test]
    fn log_summary_format() {
        let mut p = profile("h264", "fast", 23);
        p.name = "Équilibré".to_string();
        assert_eq!(
            p.log_summary("libx264"),
            "Profil : Équilibré — h264, 1280 px, CRF 23, fast, encodeur libx264"
        );
        p.max_width = 0;
        assert!(p.log_summary("h264_nvenc").contains("résolution d'origine"));
    }

    #[test]
    fn command_preview_quotes_arguments_needing_it() {
        let (args, _, _) = build(&profile("h264", "fast", 23), "libx264", true);
        let text = format_command_preview(&args);
        assert!(text.starts_with("ffmpeg -i in.mp4 -vf \"scale='min(1280,iw)':-2,format=yuv420p\""));
        assert_eq!(quote_arg_for_display("a b"), "\"a b\"");
        assert_eq!(quote_arg_for_display("plain"), "plain");
    }
}
