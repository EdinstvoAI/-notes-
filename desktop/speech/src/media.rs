//! Звук из файла — видео (mp4, mov, m4v, 3gp) или аудио (m4a, mp3, wav, flac, aac) — в 16 кГц моно.
//! Чистый Rust (symphonia): без ffmpeg и системных кодеков, одинаково на Windows и маке.

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

/// Расширения, которые принимает «перетащи файл» (как `VideoModel.types` на маке, без caf/aiff).
pub const TYPES: [&str; 11] = ["mp4", "mov", "m4v", "m4a", "m4b", "mp3", "wav", "aac", "flac", "3gp", "aif"];

pub fn decode(path: &std::path::Path) -> Result<Vec<f32>, String> {
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|_| "этот файл не открылся: нет звуковой дорожки или формат не поддержан".to_string())?;
    let mut format = probed.format;
    let codecs = symphonia::default::get_codecs();

    // В видеофайле (MP4/MOV) первая дорожка — видео, у неё нет sample_rate и аудиодекодера (#23).
    // Выбираем первую поддерживаемую аудиодорожку, отдавая приоритет дорожке с известной частотой.
    let mut chosen = None;
    let mut unsupported_audio = false;
    for track in format.tracks() {
        if track.codec_params.codec == CODEC_TYPE_NULL {
            continue;
        }
        match codecs.make(&track.codec_params, &DecoderOptions::default()) {
            Ok(dec) => {
                let has_rate = track.codec_params.sample_rate.is_some();
                if chosen.is_none() || has_rate {
                    chosen = Some((track.id, track.codec_params.sample_rate, dec));
                    if has_rate {
                        break;
                    }
                }
            }
            Err(_) => {
                if track.codec_params.sample_rate.is_some() || track.codec_params.channels.is_some() {
                    unsupported_audio = true;
                }
            }
        }
    }

    let (id, mut rate, mut decoder) = match chosen {
        Some(v) => v,
        None if unsupported_audio => return Err("аудиокодек этого файла не поддерживается".into()),
        None => return Err("в файле нет звуковой дорожки".into()),
    };

    let mut mono = Vec::new();
    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != id {
            continue;
        }
        let Ok(audio) = decoder.decode(&packet) else { continue };
        let spec = *audio.spec();
        if rate.is_none() && spec.rate > 0 {
            rate = Some(spec.rate);
        }
        let channels = spec.channels.count().max(1);
        let mut buf = SampleBuffer::<f32>::new(audio.capacity() as u64, spec);
        buf.copy_interleaved_ref(audio);
        mono.extend(buf.samples().chunks(channels).map(|c| c.iter().sum::<f32>() / channels as f32));
    }
    if mono.is_empty() {
        return Err("в файле нет звука".into());
    }
    let rate = rate.filter(|&r| r > 0).ok_or("не удалось определить частоту звука")?;
    Ok(resample(&mono, rate))
}

/// Линейная передискретизация в 16 кГц — для речи достаточно.
pub fn resample(input: &[f32], rate: u32) -> Vec<f32> {
    let target = crate::SAMPLE_RATE as f64;
    if rate as f64 == target {
        return input.to_vec();
    }
    let ratio = rate as f64 / target;
    (0..(input.len() as f64 / ratio) as usize)
        .map(|i| {
            let pos = i as f64 * ratio;
            let j = pos as usize;
            let a = input[j];
            let b = *input.get(j + 1).unwrap_or(&a);
            a + (b - a) * (pos - j as f64) as f32
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_wav(path: &std::path::Path, rate: u32, samples: &[i16]) {
        let data_len = (samples.len() * 2) as u32;
        let mut f = std::fs::File::create(path).unwrap();
        f.write_all(b"RIFF").unwrap();
        f.write_all(&(36 + data_len).to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
        f.write_all(&1u16.to_le_bytes()).unwrap(); // mono
        f.write_all(&rate.to_le_bytes()).unwrap();
        f.write_all(&(rate * 2).to_le_bytes()).unwrap();
        f.write_all(&2u16.to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        for &s in samples {
            f.write_all(&s.to_le_bytes()).unwrap();
        }
    }

    #[test]
    fn decodes_wav_and_resamples_to_16k() {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("tone.wav");
        let pcm: Vec<i16> = (0..3200).map(|i| ((i as f32 * 0.1).sin() * 12000.0) as i16).collect();
        write_wav(&wav, 32_000, &pcm);
        let out = decode(&wav).unwrap();
        assert!((out.len() as i32 - 1600).abs() <= 2, "expected ~1600 samples, got {}", out.len());
    }

    #[test]
    fn rejects_empty_and_broken_files() {
        let dir = tempfile::tempdir().unwrap();
        let empty_wav = dir.path().join("empty.wav");
        write_wav(&empty_wav, 16_000, &[]);
        assert!(decode(&empty_wav).is_err());

        let broken = dir.path().join("broken.mp4");
        std::fs::write(&broken, b"not a valid media container").unwrap();
        assert!(decode(&broken).is_err());
    }
}
