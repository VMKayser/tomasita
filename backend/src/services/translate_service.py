"""Amazon Translate service for breaking linguistic barriers in Easy Read medication guidance."""

from __future__ import annotations

from typing import Any

from ..config import Settings

SUPPORTED_LANGUAGES: dict[str, dict[str, str]] = {
    "es": {"label": "Español", "polly_voice": "Mia", "speech_lang": "es-MX", "transcribe_lang": "es-US"},
    "en": {"label": "English", "polly_voice": "Joanna", "speech_lang": "en-US", "transcribe_lang": "en-US"},
    "pt": {"label": "Português", "polly_voice": "Camila", "speech_lang": "pt-BR", "transcribe_lang": "pt-BR"},
    "fr": {"label": "Français", "polly_voice": "Lea", "speech_lang": "fr-FR", "transcribe_lang": "fr-FR"},
}

LOCAL_PHRASE_REPLACEMENTS: dict[str, list[tuple[str, str]]] = {
    "en": [
        ("Buenos días", "Good morning"),
        ("Buenas tardes", "Good afternoon"),
        ("Buenas noches", "Good evening"),
        ("Hola", "Hello"),
        ("Le corresponde su toma de las", "It is time for your dose at"),
        ("Son las", "It is"),
        ("Te toca tomar", "It is time to take"),
        ("Recuerde mirar la caja", "Please check the box"),
        ("Es la", "Look for the"),
        ("Cuando ya la haya tomado, puede decírmelo o presionar el botón verde.",
         "When you have taken it, you can tell me or press the green button."),
        ("Cuando la tomes, dime: 'sí, ya la tomé'.", "When you take it, tell me: 'yes, I took it'."),
        ("Tome 1 tableta de Losartán", "Take 1 Losartan tablet"),
        ("Tome 1 tableta", "Take 1 tablet"),
        ("Toma 1 tableta", "Take 1 tablet"),
        ("Tómela", "Take it"),
        ("para cuidar su presión arterial", "to care for your blood pressure"),
        ("para cuidar el estómago", "to protect your stomach"),
        ("para controlar el azúcar", "to control blood sugar"),
        ("Losartán", "Losartan"),
        ("Ácido acetilsalicílico", "Aspirin"),
        ("Metformina", "Metformin"),
        ("Omeprazol", "Omeprazole"),
        ("Ibuprofeno", "Ibuprofen"),
        ("tableta", "tablet"),
        ("cápsula", "capsule"),
        ("Caja azul y blanca de 30 tabletas", "Blue and white box of 30 tablets"),
        ("Caja verde y blanca de 30 tabletas", "Green and white box of 30 tablets"),
        ("Caja naranja y blanca de 20 tabletas", "Orange and white box of 20 tablets"),
        ("Caja blanca con franja roja", "White box with red stripe"),
        ("con alimentos", "with food"),
        ("con un vaso de agua", "with a glass of water"),
    ],
    "pt": [
        ("Hola", "Olá"),
        ("Son las", "São"),
        ("Te toca tomar", "Está na hora de tomar"),
        ("Es la", "Procure a"),
        ("Cuando la tomes, dime: 'sí, ya la tomé'.", "Quando tomar, diga: 'sim, já tomei'."),
        ("Toma 1 pastilla de Losartán cada mañana a las 8:00 con un vaso de agua para cuidar tu presión.",
         "Tome 1 comprimido de Losartana todas as manhãs às 8:00 com um copo de água para cuidar da pressão."),
        ("Toma 1 pastilla al mediodía a las 2:00 de la tarde después de tu comida para cuidar el estómago.",
         "Tome 1 comprimido às 14:00 após a refeição para proteger o estômago."),
        ("Toma 1 pastilla con tu desayuno a las 8:00 y otra con tu cena a las 8:00 de la noche, siempre con comida.",
         "Tome 1 comprimido no café da manhã às 8:00 e outro no jantar às 20:00, sempre com alimentos."),
        ("Solo si tienes dolor fuerte en la rodilla y tu médico lo aprobó, tómala con alimento. Revisa la alerta familiar antes.",
         "Somente se tiver dor forte no joelho e seu médico aprovar, tome com alimentos. Confira o alerta familiar antes."),
        ("Toma 1 tableta", "Tome 1 comprimido"),
        ("tableta", "comprimido"),
        ("Caja azul y blanca de 30 tabletas", "Caixa azul e branca com 30 comprimidos"),
        ("Caja verde y blanca de 30 tabletas", "Caixa verde e branca com 30 comprimidos"),
        ("Caja naranja y blanca de 20 tabletas", "Caixa laranja e branca com 20 comprimidos"),
        ("Caja blanca con franja roja", "Caixa branca com faixa vermelha"),
    ],
    "fr": [
        ("Hola", "Bonjour"),
        ("Son las", "Il est"),
        ("Te toca tomar", "Il est temps de prendre"),
        ("Es la", "Prenez la"),
        ("Cuando la tomes, dime: 'sí, ya la tomé'.", "Quand vous l'aurez prise, dites-moi : 'oui, je l'ai prise'."),
        ("Toma 1 pastilla de Losartán cada mañana a las 8:00 con un vaso de agua para cuidar tu presión.",
         "Prenez 1 comprimé de Losartan chaque matin à 8h00 avec un verre d'eau pour votre tension."),
        ("Toma 1 pastilla al mediodía a las 2:00 de la tarde después de tu comida para cuidar el estómago.",
         "Prenez 1 comprimé à 14h00 après votre repas pour protéger votre estomac."),
        ("Toma 1 pastilla con tu desayuno a las 8:00 y otra con tu cena a las 8:00 de la noche, siempre con comida.",
         "Prenez 1 comprimé au petit-déjeuner à 8h00 et un autre au dîner à 20h00, toujours avec de la nourriture."),
        ("Solo si tienes dolor fuerte en la rodilla y tu médico lo aprobó, tómala con alimento. Revisa la alerta familiar antes.",
         "Seulement si vous avez une forte douleur au genou avec l'accord du médecin, prenez-le avec un repas."),
        ("Toma 1 tableta", "Prenez 1 comprimé"),
        ("tableta", "comprimé"),
        ("Caja azul y blanca de 30 tabletas", "Boîte bleue et blanche de 30 comprimés"),
        ("Caja verde y blanca de 30 tabletas", "Boîte verte et blanche de 30 comprimés"),
        ("Caja naranja y blanca de 20 tabletas", "Boîte orange et blanche de 20 comprimés"),
        ("Caja blanca con franja roja", "Boîte blanche avec bande rouge"),
    ],
}


def get_language_meta(lang_code: str | None) -> tuple[str, dict[str, str]]:
    code = (lang_code or "es").strip().lower()
    if code not in SUPPORTED_LANGUAGES:
        code = "es"
    return code, SUPPORTED_LANGUAGES[code]


class TranslateService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    def translate_text(
        self,
        text: str,
        target_lang: str,
        source_lang: str = "es",
    ) -> dict[str, Any]:
        code, meta = get_language_meta(target_lang)
        cleaned = (text or "").strip()
        if not cleaned or code == source_lang:
            return {
                "translated_text": cleaned,
                "target_language": code,
                "language_label": meta["label"],
                "polly_voice": meta["polly_voice"],
                "speech_lang": meta["speech_lang"],
                "engine": "Idioma base (Español)" if code == source_lang else "none",
            }

        if self.settings.is_aws:
            try:
                import boto3

                client = boto3.client("translate", region_name=self.settings.aws_region)
                resp = client.translate_text(
                    Text=cleaned[:4500],
                    SourceLanguageCode=source_lang,
                    TargetLanguageCode=code,
                )
                return {
                    "translated_text": resp["TranslatedText"],
                    "target_language": code,
                    "language_label": meta["label"],
                    "polly_voice": meta["polly_voice"],
                    "speech_lang": meta["speech_lang"],
                    "engine": f"Amazon Translate ({source_lang}->{code})",
                }
            except Exception:
                pass

            # Fallback translation via Amazon Bedrock when Amazon Translate is restricted in Free Tier
            try:
                bedrock = boto3.client("bedrock-runtime", region_name=self.settings.aws_region)
                prompt = (
                    f"Translate the following Easy-Read medication instruction from {source_lang} "
                    f"to {meta['label']} ({code}). Preserve medication names, numbers, and times accurately. "
                    f"Return ONLY the translated text without quotes:\n\n{cleaned[:3000]}"
                )
                b_resp = bedrock.converse(
                    modelId=self.settings.bedrock_model_id,
                    messages=[{"role": "user", "content": [{"text": prompt}]}],
                    inferenceConfig={"maxTokens": 400, "temperature": 0.1},
                )
                translated_out = b_resp["output"]["message"]["content"][0]["text"].strip()
                if translated_out:
                    return {
                        "translated_text": translated_out,
                        "target_language": code,
                        "language_label": meta["label"],
                        "polly_voice": meta["polly_voice"],
                        "speech_lang": meta["speech_lang"],
                        "engine": f"Amazon Bedrock Translate ({source_lang}->{code})",
                    }
            except Exception:
                pass

        translated = cleaned
        for src_phrase, dst_phrase in LOCAL_PHRASE_REPLACEMENTS.get(code, []):
            translated = translated.replace(src_phrase, dst_phrase)

        return {
            "translated_text": translated,
            "target_language": code,
            "language_label": meta["label"],
            "polly_voice": meta["polly_voice"],
            "speech_lang": meta["speech_lang"],
            "engine": f"Simulador Traducción Local ({source_lang}->{code}, Translate-compatible)",
        }
