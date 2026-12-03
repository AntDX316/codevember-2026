use flate2::{write::ZlibEncoder, Compression};
use std::{
    env, fs,
    io::{self, BufRead, Read, Write},
    path::Path,
};

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

fn line(input: &mut &[u8]) -> io::Result<String> {
    let mut text = String::new();
    if input.read_line(&mut text)? == 0 {
        return Err(invalid("Unexpected end of HDR header"));
    }
    Ok(text.trim_end_matches(['\r', '\n']).to_owned())
}

fn decode_channel(input: &mut &[u8], channel: &mut [u8]) -> io::Result<()> {
    let mut remaining = channel;
    while !remaining.is_empty() {
        let mut code = [0];
        input.read_exact(&mut code)?;
        let run = code[0] > 128;
        let count = usize::from(if run { code[0] - 128 } else { code[0] });
        if count == 0 || count > remaining.len() {
            return Err(invalid("Invalid HDR scanline run"));
        }
        let (pixels, rest) = remaining.split_at_mut(count);
        if run {
            let mut value = [0];
            input.read_exact(&mut value)?;
            pixels.fill(value[0]);
        } else {
            input.read_exact(pixels)?;
        }
        remaining = rest;
    }
    Ok(())
}

fn pack(mut input: &[u8]) -> io::Result<Vec<u8>> {
    while !line(&mut input)?.is_empty() {}
    let resolution = line(&mut input)?;
    let fields: Vec<_> = resolution.split_whitespace().collect();
    let ["-Y", height, "+X", width] = fields.as_slice() else {
        return Err(invalid("Expected -Y height +X width"));
    };
    let dimension = |s: &str| {
        s.parse::<u32>()
            .ok()
            .filter(|&n| n > 0)
            .ok_or_else(|| invalid("Invalid HDR dimension"))
    };
    let (width, height) = (dimension(width)?, dimension(height)?);
    let mut planes: [Vec<u8>; 4] = Default::default();
    let mut above = [0; 4];
    for _ in 0..height {
        let w = width as usize;
        let encoded =
            (8..=32767).contains(&w) && input.starts_with(&[2, 2, (width >> 8) as u8, width as u8]);
        let mut row = Vec::new();
        if encoded {
            input = &input[4..];
            row.resize(w, 0);
        } else if input.len() / 4 < w {
            return Err(invalid("Truncated HDR pixels"));
        }
        for c in 0..4 {
            if encoded {
                decode_channel(&mut input, &mut row)?;
            }
            let mut previous = above[c];
            for x in 0..w {
                let sample = if encoded { row[x] } else { input[x * 4 + c] };
                let value = if c < 3 { sample & 0xfe } else { sample };
                planes[c].push(value.wrapping_sub(previous));
                if x == 0 {
                    above[c] = value;
                }
                previous = value;
            }
        }
        if !encoded {
            input = &input[w * 4..];
        }
    }
    let mut output = width.to_le_bytes().to_vec();
    output.extend(height.to_le_bytes());
    let mut compressor = ZlibEncoder::new(output, Compression::best());
    for plane in planes {
        compressor.write_all(&plane)?;
    }
    compressor.finish()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let [src, dest] = args.as_slice() else {
        return Err("Usage: pack-room INPUT.hdr OUTPUT.room".into());
    };
    let packed = pack(&fs::read(src)?)?;
    fs::write(dest, &packed)?;
    println!("{}: {} bytes", Path::new(dest).display(), packed.len());
    Ok(())
}
