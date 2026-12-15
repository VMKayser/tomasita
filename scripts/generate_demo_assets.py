#!/usr/bin/env python3
"""Generate realistic synthetic medical prescriptions and medication box PNGs for CuidaVoz demo.

All data is 100% synthetic/fictional for hackathon demonstration and AWS Textract/Bedrock testing.
Outputs identical PNG files to:
  - frontend/public/samples/
  - backend/sample_assets/
"""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT_DIR = Path(__file__).resolve().parent.parent
OUTPUT_DIRS = [
    ROOT_DIR / "frontend" / "public" / "samples",
    ROOT_DIR / "backend" / "sample_assets",
]

FONT_REGULAR_PATHS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
]
FONT_BOLD_PATHS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = FONT_BOLD_PATHS if bold else FONT_REGULAR_PATHS
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def draw_wrapped_text(
    draw: ImageDraw.ImageDraw,
    text: str,
    x: int,
    y: int,
    max_width: int,
    font: ImageFont.ImageFont,
    fill: tuple[int, int, int],
    line_spacing: int = 8,
) -> int:
    words = text.split()
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        bbox = draw.textbbox((0, 0), candidate, font=font)
        if bbox[2] - bbox[0] <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)

    cursor_y = y
    for line in lines:
        draw.text((x, cursor_y), line, font=font, fill=fill)
        bbox = draw.textbbox((x, cursor_y), line, font=font)
        cursor_y += (bbox[3] - bbox[1]) + line_spacing
    return cursor_y


def create_prescription_image(
    clinic: str,
    specialty: str,
    doctor: str,
    license_id: str,
    date_str: str,
    accent_rgb: tuple[int, int, int],
    medications: list[dict[str, str]],
    notes: str,
) -> Image.Image:
    width, height = 1000, 1280
    img = Image.new("RGB", (width, height), (250, 251, 253))
    draw = ImageDraw.Draw(img)

    font_title = load_font(34, bold=True)
    font_sub = load_font(22, bold=True)
    font_label = load_font(20, bold=True)
    font_body = load_font(22, bold=False)
    font_med = load_font(27, bold=True)
    font_small = load_font(18, bold=False)

    # Outer border
    draw.rectangle([28, 28, width - 28, height - 28], outline=(200, 210, 224), width=3)

    # Header band
    draw.rectangle([28, 28, width - 28, 175], fill=accent_rgb)
    draw.text((64, 54), clinic, font=font_title, fill=(255, 255, 255))
    draw.text((64, 102), f"Especialidad: {specialty}", font=font_sub, fill=(235, 244, 255))
    draw.text((64, 134), f"{doctor}  |  {license_id}", font=font_small, fill=(225, 238, 255))

    # Synthetic demo badge
    draw.rectangle([620, 196, 944, 238], fill=(254, 243, 199), outline=(217, 119, 6), width=2)
    draw.text((636, 206), "RECETA SINTETICA DE PRUEBA", font=font_small, fill=(146, 64, 14))

    # Patient info box
    draw.rectangle([60, 200, 590, 315], fill=(241, 245, 249), outline=(203, 213, 225), width=2)
    draw.text((80, 214), "Paciente: Rosa Martinez (Ejemplo Ficticio)", font=font_label, fill=(15, 23, 42))
    draw.text((80, 248), "Edad: 74 anos   |   Folio: DEMO-2026", font=font_body, fill=(51, 65, 85))
    draw.text((80, 280), f"Fecha de emision: {date_str}", font=font_body, fill=(51, 65, 85))

    # Rx Header
    draw.text((64, 348), "Rp / PRESCRIPCION MEDICA", font=font_sub, fill=accent_rgb)
    draw.line([64, 384, width - 64, 384], fill=accent_rgb, width=3)

    cursor_y = 415
    for idx, med in enumerate(medications, start=1):
        box_top = cursor_y
        draw.rectangle([64, box_top, width - 64, box_top + 250], fill=(255, 255, 255), outline=(186, 198, 214), width=2)
        draw.rectangle([64, box_top, 78, box_top + 250], fill=accent_rgb)

        draw.text((100, box_top + 20), f"{idx}. {med['name']}", font=font_med, fill=(15, 23, 42))
        y_next = draw_wrapped_text(
            draw,
            f"Indicacion: {med['dosage']}",
            100,
            box_top + 68,
            800,
            font_body,
            (30, 41, 59),
        )
        y_next = draw_wrapped_text(
            draw,
            f"Horario: {med['schedule']}",
            100,
            y_next + 8,
            800,
            font_label,
            accent_rgb,
        )
        draw_wrapped_text(
            draw,
            f"Presentacion / Caja: {med['packaging']}",
            100,
            y_next + 8,
            800,
            font_small,
            (71, 85, 105),
        )
        cursor_y += 280

    # Doctor notes
    draw.rectangle([64, cursor_y + 10, width - 64, cursor_y + 165], fill=(248, 250, 252), outline=(203, 213, 225), width=2)
    draw.text((84, cursor_y + 26), "Indicaciones adicionales:", font=font_label, fill=(15, 23, 42))
    draw_wrapped_text(draw, notes, 84, cursor_y + 62, 820, font_body, (51, 65, 85))

    # Footer signature line
    draw.line([580, 1140, 910, 1140], fill=(100, 116, 139), width=2)
    draw.text((610, 1154), doctor, font=font_label, fill=(30, 41, 59))
    draw.text((610, 1184), "Firma Medica (Documento Demo)", font=font_small, fill=(100, 116, 139))

    return img


def create_box_image(
    brand_title: str,
    generic_name: str,
    dosage_label: str,
    pack_note: str,
    primary_rgb: tuple[int, int, int],
    secondary_rgb: tuple[int, int, int],
    pill_color: tuple[int, int, int],
) -> Image.Image:
    width, height = 900, 650
    img = Image.new("RGB", (width, height), (241, 245, 249))
    draw = ImageDraw.Draw(img)

    font_big = load_font(48, bold=True)
    font_med = load_font(30, bold=True)
    font_sub = load_font(24, bold=False)
    font_small = load_font(20, bold=True)

    # Drop shadow
    draw.rounded_rectangle([96, 86, 826, 576], radius=24, fill=(203, 213, 225))
    # Main pharmaceutical box
    draw.rounded_rectangle([80, 70, 810, 560], radius=24, fill=(255, 255, 255), outline=(148, 163, 184), width=4)
    # Color stripe on left & top
    draw.rounded_rectangle([80, 70, 810, 185], radius=24, fill=primary_rgb)
    draw.rectangle([80, 140, 810, 185], fill=primary_rgb)
    draw.rectangle([80, 185, 810, 210], fill=secondary_rgb)

    draw.text((120, 102), "USO ORAL  |  CAJA DE DEMOSTRACION", font=font_small, fill=(255, 255, 255))

    # Main Drug Title
    draw.text((120, 245), brand_title, font=font_big, fill=(15, 23, 42))
    draw.text((120, 315), generic_name, font=font_med, fill=primary_rgb)

    # Dosage badge
    draw.rounded_rectangle([120, 375, 420, 445], radius=14, fill=primary_rgb)
    draw.text((146, 393), dosage_label, font=font_med, fill=(255, 255, 255))

    # Pack description
    draw.text((120, 478), pack_note, font=font_sub, fill=(51, 65, 85))

    # Stylized blister / pill icon on right
    draw.rounded_rectangle([590, 255, 765, 495], radius=18, fill=(248, 250, 252), outline=(203, 213, 225), width=3)
    for row in range(3):
        for col in range(2):
            cx = 638 + col * 78
            cy = 305 + row * 68
            draw.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=pill_color, outline=(100, 116, 139), width=2)
            draw.line([cx - 14, cy, cx + 14, cy], fill=(148, 163, 184), width=2)

    return img


def create_loose_pill_image() -> Image.Image:
    width, height = 900, 650
    img = Image.new("RGB", (width, height), (236, 231, 222))
    draw = ImageDraw.Draw(img)

    font_note = load_font(22, bold=True)
    font_small = load_font(18, bold=False)

    # Wooden/tabletop texture lines
    for y in range(0, height, 45):
        draw.line([0, y, width, y], fill=(224, 218, 207), width=2)

    # Shadow under loose pill
    draw.ellipse([365, 275, 555, 405], fill=(190, 184, 173))
    # White round tablet without packaging
    draw.ellipse([350, 255, 540, 390], fill=(252, 252, 252), outline=(180, 185, 192), width=4)
    draw.line([375, 322, 515, 322], fill=(205, 210, 218), width=3)

    draw.rounded_rectangle([220, 490, 680, 585], radius=14, fill=(254, 242, 242), outline=(220, 38, 38), width=2)
    draw.text((255, 508), "Pastilla suelta sin caja ni etiqueta", font=font_note, fill=(153, 27, 27))
    draw.text((255, 544), "Muestra para validar rechazo seguro de IA", font=font_small, fill=(127, 29, 29))

    return img


def main() -> None:
    assets: dict[str, Image.Image] = {
        "receta-cardiologia.png": create_prescription_image(
            clinic="CLINICA DEL CORAZON SAN LUCAS (DEMO)",
            specialty="Cardiologia",
            doctor="Dr. Carlos Mendoza",
            license_id="Ced. Prof. DEMO-48210",
            date_str="12 de diciembre de 2026",
            accent_rgb=(29, 78, 216),
            medications=[
                {
                    "name": "LOSARTAN 50 mg",
                    "dosage": "Tomar 1 tableta cada 24 horas por la manana para controlar la presion arterial.",
                    "schedule": "08:00 AM (todos los dias)",
                    "packaging": "Caja azul y blanca de 30 tabletas",
                },
                {
                    "name": "ACIDO ACETILSALICILICO 100 mg",
                    "dosage": "Tomar 1 tableta al mediodia junto con alimento.",
                    "schedule": "14:00 PM (despues de comer)",
                    "packaging": "Caja blanca con franja roja",
                },
            ],
            notes="No suspender medicamentos sin indicacion medica. Medir presion arterial 3 veces por semana.",
        ),
        "receta-endocrinologia.png": create_prescription_image(
            clinic="CENTRO MEDICO METABOLICO DEL VALLE (DEMO)",
            specialty="Endocrinologia",
            doctor="Dra. Elena Vargas",
            license_id="Ced. Prof. DEMO-73914",
            date_str="12 de diciembre de 2026",
            accent_rgb=(4, 120, 87),
            medications=[
                {
                    "name": "METFORMINA 850 mg",
                    "dosage": "Tomar 1 tableta con el desayuno y 1 tableta con la cena.",
                    "schedule": "08:00 AM y 20:00 PM (con alimentos)",
                    "packaging": "Caja verde y blanca de 30 tabletas",
                },
            ],
            notes="Tomar siempre acompanada de comida para evitar malestar estomacal. Mantener hidratacion.",
        ),
        "receta-traumatologia.png": create_prescription_image(
            clinic="UNIDAD DE ORTOPEDIA Y TRAUMATOLOGIA (DEMO)",
            specialty="Traumatologia",
            doctor="Dr. Javier Morales",
            license_id="Ced. Prof. DEMO-91502",
            date_str="13 de diciembre de 2026",
            accent_rgb=(194, 65, 12),
            medications=[
                {
                    "name": "IBUPROFENO 400 mg",
                    "dosage": "Tomar 1 tableta cada 8 horas si hay dolor articular en rodilla.",
                    "schedule": "08:00 AM, 16:00 PM y 23:00 PM (si hay dolor)",
                    "packaging": "Caja naranja y blanca de 20 tabletas",
                },
            ],
            notes="Revisar compatibilidad con otros tratamientos previos si toma medicamentos para la presion o aspirina.",
        ),
        "receta-riesgo-negligencia.png": create_prescription_image(
            clinic="CONSULTORIO EXTERNO DE URGENCIAS (DEMO RAG)",
            specialty="Urgencias",
            doctor="Dr. Demo Alerta",
            license_id="Ced. Prof. DEMO-00099",
            date_str="14 de diciembre de 2026",
            accent_rgb=(153, 27, 27),
            medications=[
                {
                    "name": "IBUPROFENO 800 mg",
                    "dosage": "Tomar 1 tableta cada 6 horas por dolor lumbar fuerte (4 veces al dia).",
                    "schedule": "06:00 AM, 12:00 PM, 18:00 PM y 23:59 PM",
                    "packaging": "Caja naranja y blanca 800 mg",
                },
                {
                    "name": "DIAZEPAM 10 mg",
                    "dosage": "Tomar 1 tableta cada 12 horas para dormir y relajar musculos.",
                    "schedule": "09:00 AM y 21:00 PM",
                    "packaging": "Caja morada y gris 10 mg",
                },
            ],
            notes="MUESTRA SINTETICA PARA DEMOSTRAR AUDITORIA RAG CONTRA SOBREDOSIS Y CRITERIOS GERIATRICOS DE BEERS.",
        ),
        "caja-losartan.png": create_box_image(
            brand_title="LOSARTAN",
            generic_name="Losartan Potasico  |  Via Oral",
            dosage_label="50 mg  x 30 tab",
            pack_note="Caja azul y blanca - Control de presion arterial",
            primary_rgb=(29, 78, 216),
            secondary_rgb=(96, 165, 250),
            pill_color=(239, 246, 255),
        ),
        "caja-metformina.png": create_box_image(
            brand_title="METFORMINA",
            generic_name="Clorhidrato de Metformina  |  Via Oral",
            dosage_label="850 mg  x 30 tab",
            pack_note="Caja verde y blanca - Control de glucosa",
            primary_rgb=(4, 120, 87),
            secondary_rgb=(52, 211, 153),
            pill_color=(236, 253, 245),
        ),
        "caja-ibuprofeno.png": create_box_image(
            brand_title="IBUPROFENO",
            generic_name="Ibuprofeno Antiinflamatorio  |  Via Oral",
            dosage_label="400 mg  x 20 tab",
            pack_note="Caja naranja y blanca - Dolor articular",
            primary_rgb=(194, 65, 12),
            secondary_rgb=(251, 146, 60),
            pill_color=(255, 247, 237),
        ),
        "caja-aspirina.png": create_box_image(
            brand_title="ACIDO ACETILSALICILICO",
            generic_name="Acido Acetilsalicilico Baja Dosis  |  Oral",
            dosage_label="100 mg  x 30 tab",
            pack_note="Caja blanca con franja roja - Corazon",
            primary_rgb=(220, 38, 38),
            secondary_rgb=(248, 113, 113),
            pill_color=(254, 242, 242),
        ),
        "caja-diazepam.png": create_box_image(
            brand_title="DIAZEPAM",
            generic_name="Diazepam Benzodiacepina  |  Via Oral",
            dosage_label="10 mg  x 20 tab",
            pack_note="Caja morada y gris - Alerta geriatrica Beers",
            primary_rgb=(109, 40, 217),
            secondary_rgb=(167, 139, 250),
            pill_color=(245, 243, 255),
        ),
        "pastilla-suelta.png": create_loose_pill_image(),
    }

    for out_dir in OUTPUT_DIRS:
        out_dir.mkdir(parents=True, exist_ok=True)
        for filename, image in assets.items():
            target = out_dir / filename
            image.save(target, format="PNG")
            print(f"Generated {target}")


if __name__ == "__main__":
    main()
