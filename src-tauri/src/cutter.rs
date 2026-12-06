//! Découpe d'une vidéo sans ré-encodage (`-c copy`) : choix d'un début et d'une fin, nouveau fichier `<nom>_cut.<ext>`.

use crate::logger::{log_error, log_info, log_success};
use crate::scanner::{
    extract_metadata_from_probe, get_video_info, is_supported_video_extension, normalize_path,
    strip_long_prefix,
};
use crate::compressor::{parse_out_time_ms, parse_speed};
use crate::state::{kill_process_tree, next_run_id, AppState, CREATE_NO_WINDOW};
use base64::Engine;
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as TokioCommand;

#[cfg(windows)]
#[allow(unused_imports)]
use std::os::windows::process::CommandExt;

/// Fenêtre de recherche (en secondes) de l'image clé précédant le point de début.
const KEYFRAME_LOOKBACK_SECS: f64 = 60.0;
const CUT_SUFFIX: &str = "_cut";

#[derive(Serialize, Clone, Debug)]
pub struct CutVideoInfo {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub duration: f64,
    pub width: Option<u64>,
    pub height: Option<u64>,
    pub fps: Option<f64>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub size_bytes: u64,
    pub default_output: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct CutEventPayload {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub speed: Option<f64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct CutResponse {
    pub status: String,
    pub output_path: Option<String>,
    pub output_size_bytes: Option<u64>,
    pub output_duration: Option<f64>,
    pub elapsed_seconds: f64,
}

struct ActiveCut {
    run_id: u64,
    cancel_tx: Option<tokio::sync::oneshot::Sender<()>>,
    pid: Option<u32>,
    temp_path: PathBuf,
}

fn active_cut() -> &'static Mutex<Option<ActiveCut>> {
    static ACTIVE: OnceLock<Mutex<Option<ActiveCut>>> = OnceLock::new();
    ACTIVE.get_or_init(|| Mutex::new(None))
}

fn lock_active() -> std::sync::MutexGuard<'static, Option<ActiveCut>> {
    active_cut()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Arrête la découpe en cours (fermeture de l'application) et supprime son fichier temporaire.
pub fn cancel_active_cut() -> bool {
    let taken = lock_active().take();
    match taken {
        Some(mut active) => {
            if let Some(tx) = active.cancel_tx.take() {
                let _ = tx.send(());
            }
            if let Some(pid) = active.pid {
                kill_process_tree(pid);
            }
            let _ = std::fs::remove_file(&active.temp_path);
            true
        }
        None => false,
    }
}

/// Premier chemin libre `<dossier>/<stem>_cut.<ext>`, puis `<stem>_cut (2).<ext>`, etc. N'écrase jamais.
pub fn unique_cut_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let ext_part = if ext.is_empty() {
        String::new()
    } else {
        format!(".{}", ext)
    };
    let first = dir.join(format!("{}{}{}", stem, CUT_SUFFIX, ext_part));
    if !exists_or_dangling(&first) {
        return first;
    }
    (2u32..)
        .map(|n| dir.join(format!("{}{} ({}){}", stem, CUT_SUFFIX, n, ext_part)))
        .find(|p| !exists_or_dangling(p))
        .expect("espace de noms de fichiers épuisé")
}

fn exists_or_dangling(path: &Path) -> bool {
    path.exists() || std::fs::symlink_metadata(path).is_ok()
}

fn split_name(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    (stem, ext)
}

fn parse_fps(value: &str) -> Option<f64> {
    let (num, den) = value.split_once('/')?;
    let (num, den) = (num.parse::<f64>().ok()?, den.parse::<f64>().ok()?);
    if den > 0.0 && num > 0.0 {
        Some(num / den)
    } else {
        None
    }
}

fn first_stream<'a>(info: &'a Value, kind: &str) -> Option<&'a Value> {
    info.get("streams")?
        .as_array()?
        .iter()
        .find(|s| s.get("codec_type").and_then(|c| c.as_str()) == Some(kind))
}

fn stream_str(stream: Option<&Value>, key: &str) -> Option<String> {
    stream?.get(key)?.as_str().map(|s| s.to_string())
}

/// Valide un chemin vidéo existant à découper et renvoie le chemin normalisé.
fn validate_source(raw: &str) -> Result<String, String> {
    let normalized = normalize_path(raw);
    if normalized.is_empty() {
        return Err("Chemin de fichier manquant".to_string());
    }
    if !is_supported_video_extension(&normalized) {
        return Err(
            "Format non supporté (.mp4, .mov, .mkv, .avi, .webm uniquement)".to_string(),
        );
    }
    if !Path::new(&normalized).is_file() {
        return Err("Fichier introuvable".to_string());
    }
    Ok(normalized)
}

/// Arguments FFmpeg de la découpe : copie directe des flux, aucun ré-encodage.
pub fn build_cut_args(
    input: &str,
    output: &str,
    start: f64,
    duration: f64,
    ext: &str,
) -> Vec<String> {
    let ext = ext.to_lowercase();
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-nostdin".into(),
        "-y".into(),
        "-ss".into(),
        format!("{:.3}", start),
        "-i".into(),
        input.into(),
        "-t".into(),
        format!("{:.3}", duration),
        "-map".into(),
        "0:v".into(),
        "-map".into(),
        "0:a?".into(),
    ];
    if ext == "mkv" || ext == "webm" {
        args.extend(["-map".into(), "0:s?".into()]);
    }
    args.extend([
        "-c".into(),
        "copy".into(),
        "-map_metadata".into(),
        "0".into(),
        "-avoid_negative_ts".into(),
        "make_zero".into(),
    ]);
    if ext == "mp4" || ext == "mov" {
        args.extend(["-movflags".into(), "+faststart".into()]);
    }
    args.extend([
        "-progress".into(),
        "pipe:2".into(),
        "-nostats".into(),
        output.into(),
    ]);
    args
}

/// Dernière image clé (`pts <= time`) lue dans la sortie CSV `pts_time,flags` de ffprobe.
pub fn parse_keyframe_before(csv: &str, time: f64) -> Option<f64> {
    csv.lines()
        .filter_map(|line| {
            let mut parts = line.trim().split(',');
            let pts = parts.next()?.parse::<f64>().ok()?;
            let flags = parts.next()?;
            if flags.contains('K') && pts <= time + 0.0005 {
                Some(pts)
            } else {
                None
            }
        })
        .fold(None, |best: Option<f64>, pts| match best {
            Some(b) if b >= pts => Some(b),
            _ => Some(pts),
        })
}

fn find_keyframe_before(ffprobe_path: &Path, input: &str, time: f64) -> f64 {
    if time <= 0.0 {
        return 0.0;
    }
    let from = (time - KEYFRAME_LOOKBACK_SECS).max(0.0);
    let interval = format!("{:.3}%{:.3}", from, time + 0.001);
    let mut cmd = Command::new(ffprobe_path);
    cmd.args([
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "packet=pts_time,flags",
        "-of",
        "csv=p=0",
        "-read_intervals",
        &interval,
        input,
    ]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    match cmd.output() {
        Ok(out) if out.status.success() => {
            parse_keyframe_before(&String::from_utf8_lossy(&out.stdout), time).unwrap_or(0.0)
        }
        _ => time,
    }
}

#[tauri::command]
pub async fn probe_cut_video(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
) -> Result<CutVideoInfo, String> {
    let normalized = validate_source(&file_path)?;
    let clean = strip_long_prefix(&normalized);
    let ffprobe_path = state.ffprobe_path.clone();
    let probe_input = normalized.clone();
    let info = tokio::task::spawn_blocking(move || get_video_info(&ffprobe_path, &probe_input))
        .await
        .map_err(|e| format!("Erreur interne ffprobe : {}", e))?;
    if info.is_null() {
        return Err("Impossible de lire cette vidéo (ffprobe a échoué)".to_string());
    }
    let (duration, _, _) = extract_metadata_from_probe(&info);
    let duration = duration
        .filter(|d| *d > 0.0)
        .ok_or_else(|| "Durée de la vidéo introuvable".to_string())?;

    let video = first_stream(&info, "video");
    let audio = first_stream(&info, "audio");
    let path = Path::new(&clean);
    let (stem, ext) = split_name(path);
    let dir = path.parent().unwrap_or_else(|| Path::new(""));
    let size_bytes = std::fs::metadata(&normalized).map(|m| m.len()).unwrap_or(0);

    // Autorise la lecture de ce seul fichier par le lecteur <video> (protocole asset).
    let _ = app.asset_protocol_scope().allow_file(&clean);

    Ok(CutVideoInfo {
        path: clean.clone(),
        file_name: path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        extension: ext.clone(),
        duration,
        width: video.and_then(|v| v.get("width")).and_then(|v| v.as_u64()),
        height: video.and_then(|v| v.get("height")).and_then(|v| v.as_u64()),
        fps: stream_str(video, "avg_frame_rate")
            .as_deref()
            .and_then(parse_fps)
            .or_else(|| stream_str(video, "r_frame_rate").as_deref().and_then(parse_fps)),
        video_codec: stream_str(video, "codec_name"),
        audio_codec: stream_str(audio, "codec_name"),
        size_bytes,
        default_output: unique_cut_path(dir, &stem, &ext)
            .to_string_lossy()
            .to_string(),
    })
}

/// Début réellement utilisé par la copie directe : l'image clé qui précède `time`.
#[tauri::command]
pub async fn snap_to_keyframe(
    state: State<'_, AppState>,
    file_path: String,
    time: f64,
) -> Result<f64, String> {
    let normalized = validate_source(&file_path)?;
    let ffprobe_path = state.ffprobe_path.clone();
    tokio::task::spawn_blocking(move || find_keyframe_before(&ffprobe_path, &normalized, time))
        .await
        .map_err(|e| format!("Erreur interne ffprobe : {}", e))
}

/// Largeur maximale (px) des images d'aperçu extraites quand `<video>` ne sait pas lire le fichier.
const PREVIEW_FRAME_MAX_WIDTH: u32 = 960;

/// Arguments FFmpeg pour extraire une seule image JPEG (sur stdout) à `time`.
pub fn build_frame_args(input: &str, time: f64) -> Vec<String> {
    vec![
        "-v".into(),
        "error".into(),
        "-ss".into(),
        format!("{:.3}", time.max(0.0)),
        "-i".into(),
        input.into(),
        "-frames:v".into(),
        "1".into(),
        "-an".into(),
        "-sn".into(),
        "-vf".into(),
        format!("scale='min({},iw)':-2", PREVIEW_FRAME_MAX_WIDTH),
        "-pix_fmt".into(),
        "yuvj420p".into(),
        "-q:v".into(),
        "5".into(),
        "-f".into(),
        "image2pipe".into(),
        "-c:v".into(),
        "mjpeg".into(),
        "pipe:1".into(),
    ]
}

/// Image d'aperçu (data URI JPEG) pour les formats que le lecteur `<video>` ne décode pas (HEVC, mkv…).
#[tauri::command]
pub async fn extract_preview_frame(
    state: State<'_, AppState>,
    file_path: String,
    time: f64,
) -> Result<String, String> {
    let normalized = validate_source(&file_path)?;
    let ffmpeg_path = state.ffmpeg_path.clone();
    let output = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&ffmpeg_path);
        cmd.args(build_frame_args(&normalized, time))
            .stdin(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.output()
    })
    .await
    .map_err(|e| format!("Erreur interne ffmpeg : {}", e))?
    .map_err(|e| format!("Impossible de lancer ffmpeg : {}", e))?;
    if !output.status.success() || output.stdout.is_empty() {
        return Err("Image d'aperçu indisponible".to_string());
    }
    Ok(format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&output.stdout)
    ))
}

/// Chemin de sortie proposé pour un dossier donné (bouton « Changer le dossier »).
#[tauri::command]
pub fn suggest_cut_output(file_path: String, output_dir: Option<String>) -> Result<String, String> {
    let normalized = validate_source(&file_path)?;
    let clean = strip_long_prefix(&normalized);
    let path = Path::new(&clean);
    let (stem, ext) = split_name(path);
    let dir = match output_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => PathBuf::from(strip_long_prefix(&normalize_path(d))),
        None => path.parent().unwrap_or_else(|| Path::new("")).to_path_buf(),
    };
    if !dir.is_dir() {
        return Err("Dossier de sortie introuvable".to_string());
    }
    Ok(unique_cut_path(&dir, &stem, &ext).to_string_lossy().to_string())
}

fn emit_cut(app: &AppHandle, status: &str, progress: Option<f64>, speed: Option<f64>) {
    let _ = app.emit(
        "cut://event",
        CutEventPayload {
            status: status.to_string(),
            progress,
            speed,
        },
    );
}

#[tauri::command]
pub async fn start_cut(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    start: f64,
    end: f64,
    output_dir: Option<String>,
) -> Result<CutResponse, String> {
    let normalized = validate_source(&file_path)?;
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
        return Err("Points de coupe invalides (la fin doit suivre le début)".to_string());
    }
    let duration = end - start;
    if duration < 0.5 {
        return Err("La partie conservée doit durer au moins 0,5 seconde".to_string());
    }

    let clean = strip_long_prefix(&normalized);
    let source = Path::new(&clean);
    let (stem, ext) = split_name(source);
    let out_dir = match output_dir.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => PathBuf::from(strip_long_prefix(&normalize_path(d))),
        None => source.parent().unwrap_or_else(|| Path::new("")).to_path_buf(),
    };
    if !out_dir.is_dir() {
        return Err("Dossier de sortie introuvable".to_string());
    }

    let planned = unique_cut_path(&out_dir, &stem, &ext);
    let temp_path = {
        let (planned_stem, _) = split_name(&planned);
        out_dir.join(format!("{}.tmp.{}", planned_stem, ext))
    };

    let run_id = next_run_id();
    let (cancel_tx, mut cancel_rx) = tokio::sync::oneshot::channel::<()>();
    {
        let mut guard = lock_active();
        if guard.is_some() {
            return Err("Une découpe est déjà en cours".to_string());
        }
        *guard = Some(ActiveCut {
            run_id,
            cancel_tx: Some(cancel_tx),
            pid: None,
            temp_path: temp_path.clone(),
        });
    }
    let release = || {
        let mut guard = lock_active();
        if guard.as_ref().map(|a| a.run_id) == Some(run_id) {
            guard.take();
            true
        } else {
            false
        }
    };

    let args = build_cut_args(
        &clean,
        &temp_path.to_string_lossy(),
        start,
        duration,
        &ext,
    );
    log_info(
        &app,
        format!(
            "[CUT] Découpe sans ré-encodage de « {} » : {:.3}s → {:.3}s",
            clean, start, end
        ),
    );

    let mut cmd = TokioCommand::new(&state.ffmpeg_path);
    cmd.args(&args).stdout(Stdio::null()).stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let started = Instant::now();
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            release();
            let msg = format!("Impossible de lancer FFmpeg : {}", e);
            log_error(&app, format!("[ERROR] {}", msg));
            return Err(msg);
        }
    };
    let child_pid = child.id();
    if let Some(active) = lock_active().as_mut().filter(|a| a.run_id == run_id) {
        active.pid = child_pid;
    }
    emit_cut(&app, "started", Some(0.0), None);

    let stderr = child.stderr.take();
    let app_for_stderr = app.clone();
    let stderr_task = tokio::spawn(async move {
        let mut tail: Vec<String> = Vec::new();
        if let Some(stream) = stderr {
            let mut lines = BufReader::new(stream).lines();
            let mut latest_speed: Option<f64> = None;
            let mut last_sent = -1.0_f64;
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(spd) = parse_speed(&line) {
                    latest_speed = Some(spd);
                }
                if let Some(us) = parse_out_time_ms(&line) {
                    let pct = ((us as f64 / 1_000_000.0) / duration * 100.0).clamp(0.0, 100.0);
                    if (pct - last_sent).abs() >= 0.5 {
                        last_sent = pct;
                        emit_cut(&app_for_stderr, "progress", Some((pct * 10.0).round() / 10.0), latest_speed);
                    }
                } else if !line.contains('=') {
                    tail.push(line);
                    if tail.len() > 8 {
                        tail.remove(0);
                    }
                }
            }
        }
        tail
    });

    let mut cancelled = false;
    let status = tokio::select! {
        res = child.wait() => res,
        _ = &mut cancel_rx => {
            cancelled = true;
            if let Some(pid) = child_pid {
                kill_process_tree(pid);
            }
            let _ = child.kill().await;
            child.wait().await
        }
    };
    let stderr_tail = stderr_task.await.unwrap_or_default();
    // `false` : arrêtée de l'extérieur (fermeture de l'application).
    let still_owned = release();

    if cancelled || !still_owned {
        let _ = std::fs::remove_file(&temp_path);
        log_info(&app, "[CUT] Découpe annulée".to_string());
        emit_cut(&app, "cancelled", None, None);
        return Ok(CutResponse {
            status: "cancelled".to_string(),
            output_path: None,
            output_size_bytes: None,
            output_duration: None,
            elapsed_seconds: started.elapsed().as_secs_f64(),
        });
    }

    let fail = |msg: String| -> String {
        let _ = std::fs::remove_file(&temp_path);
        log_error(&app, format!("[ERROR] {}", msg));
        emit_cut(&app, "error", None, None);
        msg
    };

    match status {
        Ok(s) if s.success() => {}
        Ok(s) => {
            let detail = stderr_tail.join(" | ");
            return Err(fail(format!(
                "FFmpeg a échoué (code {}) : {}",
                s.code().map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
                detail
            )));
        }
        Err(e) => return Err(fail(format!("Erreur FFmpeg : {}", e))),
    }

    let size = std::fs::metadata(&temp_path).map(|m| m.len()).unwrap_or(0);
    if size == 0 {
        return Err(fail("Le fichier découpé est vide".to_string()));
    }

    // Nom recalculé au dernier moment : `rename` écraserait un fichier apparu entre-temps.
    let final_path = unique_cut_path(&out_dir, &stem, &ext);
    if let Err(e) = std::fs::rename(&temp_path, &final_path) {
        return Err(fail(format!("Impossible de finaliser le fichier : {}", e)));
    }

    let ffprobe_path = state.ffprobe_path.clone();
    let probe_target = final_path.to_string_lossy().to_string();
    let output_duration = tokio::task::spawn_blocking(move || {
        let info = get_video_info(&ffprobe_path, &probe_target);
        extract_metadata_from_probe(&info).0
    })
    .await
    .ok()
    .flatten();

    let output_path = final_path.to_string_lossy().to_string();
    emit_cut(&app, "done", Some(100.0), None);
    log_success(&app, format!("[CUT] Fichier créé : {}", output_path));

    Ok(CutResponse {
        status: "success".to_string(),
        output_path: Some(output_path),
        output_size_bytes: Some(size),
        output_duration,
        elapsed_seconds: started.elapsed().as_secs_f64(),
    })
}

#[tauri::command]
pub fn cancel_cut() -> bool {
    cancel_active_cut()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::File;
    use tempfile::tempdir;

    #[test]
    fn unique_cut_path_never_overwrites() {
        let dir = tempdir().unwrap();
        let first = unique_cut_path(dir.path(), "obs", "mp4");
        assert_eq!(first, dir.path().join("obs_cut.mp4"));

        File::create(&first).unwrap();
        let second = unique_cut_path(dir.path(), "obs", "mp4");
        assert_eq!(second, dir.path().join("obs_cut (2).mp4"));

        File::create(&second).unwrap();
        assert_eq!(
            unique_cut_path(dir.path(), "obs", "mp4"),
            dir.path().join("obs_cut (3).mp4")
        );
    }

    #[test]
    fn cut_args_copy_streams_without_reencoding() {
        let args = build_cut_args("in.mp4", "out.tmp.mp4", 12.5, 60.0, "mp4");
        let pos = |k: &str| args.iter().position(|a| a == k).unwrap();
        assert!(pos("-ss") < pos("-i"), "-ss avant -i : positionnement rapide");
        assert_eq!(args[pos("-ss") + 1], "12.500");
        assert_eq!(args[pos("-t") + 1], "60.000");
        assert!(args.windows(2).any(|w| w == ["-c", "copy"]));
        assert!(args.windows(2).any(|w| w == ["-movflags", "+faststart"]));
        assert!(!args.iter().any(|a| a == "-c:v" || a == "-c:a" || a == "libx264"));
        assert_eq!(args.last().unwrap(), "out.tmp.mp4");

        let mkv = build_cut_args("in.mkv", "out.tmp.mkv", 0.0, 5.0, "mkv");
        assert!(mkv.windows(2).any(|w| w == ["-map", "0:s?"]));
        assert!(!mkv.iter().any(|a| a == "-movflags"));
    }

    #[test]
    fn keyframe_parser_picks_last_keyframe_before_time() {
        let csv = "10.000,K__\n10.500,___\n12.000,K__\n12.500,___\n14.000,K__\n";
        assert_eq!(parse_keyframe_before(csv, 13.0), Some(12.0));
        assert_eq!(parse_keyframe_before(csv, 12.0), Some(12.0));
        assert_eq!(parse_keyframe_before(csv, 9.0), None);
        assert_eq!(parse_keyframe_before("garbage\n,\n", 5.0), None);
    }

    #[test]
    fn validate_source_rejects_bad_input() {
        assert!(validate_source("").is_err());
        assert!(validate_source(r"C:\x\doc.pdf").is_err());
        assert!(validate_source(r"C:\x\absent_12345.mp4").is_err());
    }

    /// E2E : génère une vidéo de 6 s (images clés chaque seconde), coupe [2 s ; 5 s] en copie directe.
    #[test]
    fn e2e_cut_copies_streams_and_shortens_video() {
        let ffmpeg = crate::state::resolve_binary_path("ffmpeg");
        let ffprobe = crate::state::resolve_binary_path("ffprobe");
        if !ffmpeg.exists() || !ffprobe.exists() {
            eprintln!("ffmpeg/ffprobe introuvables : test E2E ignoré");
            return;
        }
        let dir = tempdir().unwrap();
        let input = dir.path().join("src.mp4");
        let gen = Command::new(&ffmpeg)
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=6",
                "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
                "-c:v", "libx264", "-g", "25", "-keyint_min", "25", "-sc_threshold", "0",
                "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
            ])
            .arg(&input)
            .output()
            .unwrap();
        assert!(gen.status.success(), "génération échouée");

        let kf = find_keyframe_before(&ffprobe, &input.to_string_lossy(), 2.4);
        assert!((kf - 2.0).abs() < 0.05, "image clé attendue ≈ 2.0, obtenu {}", kf);

        let out = dir.path().join("src_cut.mp4");
        let args = build_cut_args(
            &input.to_string_lossy(),
            &out.to_string_lossy(),
            2.0,
            3.0,
            "mp4",
        );
        let run = Command::new(&ffmpeg).args(&args).output().unwrap();
        assert!(run.status.success(), "{}", String::from_utf8_lossy(&run.stderr));

        let info = get_video_info(&ffprobe, &out.to_string_lossy());
        let (dur, _, _) = extract_metadata_from_probe(&info);
        let dur = dur.expect("durée");
        assert!((dur - 3.0).abs() < 0.3, "durée attendue ≈ 3 s, obtenue {}", dur);
        assert_eq!(
            first_stream(&info, "video").and_then(|v| v.get("codec_name")).and_then(|c| c.as_str()),
            Some("h264")
        );
        assert!(first_stream(&info, "audio").is_some());
    }

    #[test]
    fn e2e_frame_args_produce_a_jpeg() {
        let ffmpeg = crate::state::resolve_binary_path("ffmpeg");
        if !ffmpeg.exists() {
            eprintln!("ffmpeg introuvable : test E2E ignoré");
            return;
        }
        let dir = tempdir().unwrap();
        let input = dir.path().join("src.mp4");
        let gen = Command::new(&ffmpeg)
            .args([
                "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=4",
                "-c:v", "libx265", "-g", "50", "-pix_fmt", "yuv420p",
            ])
            .arg(&input)
            .output()
            .unwrap();
        assert!(gen.status.success(), "génération échouée");

        let out = Command::new(&ffmpeg)
            .args(build_frame_args(&input.to_string_lossy(), 2.5))
            .output()
            .unwrap();
        assert!(out.status.success());
        assert!(out.stdout.starts_with(&[0xFF, 0xD8]), "JPEG attendu");
    }
}
