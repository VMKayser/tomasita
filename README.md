# Tomasita — Cuidador Autónomo de Medicación por Voz y Visión

![Reto 3: Impacto Social](https://img.shields.io/badge/Hackathon_AWS-Reto_3%3A_Impacto_Social-dc2626?style=for-the-badge)
![AWS Serverless](https://img.shields.io/badge/AWS_Serverless-10_Servicios-0f4c81?style=for-the-badge)
![Accesibilidad](https://img.shields.io/badge/Accesibilidad-WCAG_2.2_AA%2FAAA-059669?style=for-the-badge)
![Stack](https://img.shields.io/badge/Python_3.12_+_React_TS-0d9488?style=for-the-badge)
![License: MIT](https://img.shields.io/badge/License-MIT-334155?style=for-the-badge)

> **Hackathon AWS desde Cero (Código Facilito + AWS) — Reto 3: Impacto Social**
>
> *Un chat de IA espera a que el usuario abra la app, suba una foto y pregunte. **Tomasita** sigue trabajando por su cuenta cuando nadie está mirando: consolida recetas de múltiples médicos, detecta cruces peligrosos, llama con voz cálida al adulto mayor a la hora exacta, verifica la caja correcta con la cámara y avisa automáticamente a la familia si no hay confirmación.*

---

## Entregables del Hackathon

- **Repositorio GitHub:** [`https://github.com/VMKayser/tomasita`](https://github.com/VMKayser/tomasita)
- **Demo web pública en AWS (CloudFront HTTPS):** [`https://dad314wb1jxq5.cloudfront.net`](https://dad314wb1jxq5.cloudfront.net) *(Desplegado en región `us-east-2`)*
- **Video de presentación (máx. 5:00 min):** *Pendiente de adjuntar enlace final*

---

## Vistas Principales de la Aplicación

<table>
  <tr>
    <td width="66%" valign="top">
      <h3>Panel Familiar / Cuidador</h3>
      <p>Consolidación de recetas multi-médico, detección automática de interacciones, CRUD de tratamientos, reprogramación de horarios, reporte médico imprimible en PDF y telemetría AWS en vivo.</p>
      <img src="docs/screenshots/panel-cuidador.png" alt="Panel Familiar y Gestión de Recetas de Tomasita" width="100%" />
    </td>
    <td width="34%" valign="top">
      <h3>Modo Paciente ("Modo Abuela")</h3>
      <p>Accesibilidad radical con 1 acción clara por pantalla, tipografía hiperlegible, Alto Contraste, traducción multilingüe, voz en español y botones táctiles gigantes.</p>
      <img src="docs/screenshots/modo-paciente.png" alt="Modo Paciente accesible de Tomasita en vista móvil" width="100%" />
    </td>
  </tr>
</table>

---

## El Problema y Por Qué Tomasita No Es Otro Chat

Millones de adultos mayores y personas con discapacidad visual, auditiva, motriz o cognitiva abandonan o confunden sus tratamientos médicos porque:
1. Cada especialista entrega una receta distinta en papel, con tecnicismos y letras pequeñas.
2. Un asistente conversacional tradicional es **reactivo**: si la persona olvidó la hora de la pastilla, tiene baja visión o no domina un teclado, un chat jamás interviene por su cuenta.
3. Las cajas genéricas se parecen entre sí y las pastillas sueltas sin empaque generan errores graves de toma.

| Aspecto | Chat de IA convencional | **Tomasita (Autónomo en AWS)** |
| :--- | :--- | :--- |
| **Iniciativa** | Reactivo: espera a que el usuario abra el chat y pregunte | **Proactivo**: **EventBridge Scheduler + Step Functions** disparan la llamada a la hora exacta |
| **Escalamiento familiar** | Ninguno: si el usuario no responde, no pasa nada | **Autónomo**: tras vencer la ventana sin confirmación, **Amazon SNS** avisa al cuidador |
| **Memoria entre consultas** | Sesiones aisladas por foto | **Consolidación persistente** en **DynamoDB** entre Cardiología, Endocrinología, Traumatología, etc. |
| **Seguridad visual** | Puede adivinar si ve una tableta blanca suelta | **Regla estricta**: rechaza pastillas sueltas (`UNCLEAR_LOOSE_PILL`) y exige mostrar la caja/blíster |
| **Inclusión y barreras** | Interfaz estándar de chat de texto | **Modo Paciente** con `Atkinson Hyperlegible`, Lectura Fácil, Alto Contraste, voz **Polly** y **Translate** |

---

## Casos de Uso Principales

1. **Consolidación multi-médico y detección de cruces peligrosos:**
   El cuidador sube recetas de distintos especialistas (o prueba las 3 recetas sintéticas de Cardiología, Endocrinología y Traumatología). **Amazon Textract + Bedrock** extraen medicamentos, horarios y color de empaque en **Lectura Fácil**, y el motor farmacológico cruza todos los tratamientos activos para alertar al instante conflictos como *Ibuprofeno + Losartán* o *Ibuprofeno + Ácido Acetilsalicílico*.
2. **Llamada autónoma proactiva y confirmación hablada:**
   Al llegar la hora programada (o al disparar la demo), **AWS Step Functions** pone la toma en estado `RINGING`. El navegador del paciente abre la llamada entrante con timbre suave, **Amazon Polly** lee las indicaciones en voz cálida y **Amazon Transcribe** (o micrófono del navegador) reconoce frases naturales como *"sí, ya la tomé"*, *"repite"* o *"ayuda"*.
3. **Escalamiento automático a la familia vía Amazon SNS:**
   Si vence el temporizador (`WaitForConfirmation`) sin confirmación —o si el adulto mayor toca *"Necesito ayuda"*— el flujo marca la toma como `ESCALATED` y publica una alerta real por **Amazon SNS** (Email / SMS + alerta crítica en el Panel Cuidador).
4. **Verificador visual de cajas con cámara y rechazo seguro:**
   Antes de tomar la pastilla, el paciente apunta su cámara a la caja (o selecciona las muestras rápidas). **Textract + Bedrock Multimodal** responden en pantalla y en voz alta: `MATCH` (verde, permite confirmar la toma), `MISMATCH` (rojo, advierte qué caja es y cuál toca) o `UNCLEAR_LOOSE_PILL` (ámbar, rechaza validar una pastilla suelta sin empaque).
5. **Inclusión multilingüe, gestión de tratamientos y reporte médico PDF:**
   El paciente puede traducir sus indicaciones y voz al instante entre Español (`Mia`), Inglés (`Joanna`), Portugués (`Camila`) y Francés (`Lea`) con **Amazon Translate + Polly**. El cuidador puede agregar o suspender medicamentos recalculando interacciones y reglas de **EventBridge Scheduler**, reprogramar horarios e imprimir/guardar un reporte clínico limpio para consulta médica.

---

## Arquitectura Serverless en AWS

```mermaid
flowchart TB
    UserCaregiver["Cuidador / Familia (Web)"] --> CF["Amazon CloudFront + S3 Web"]
    UserPatient["Adulto Mayor - Modo Paciente"] --> CF
    CF --> APIGW["Amazon API Gateway (HTTP API v2)"]
    APIGW --> LambdaAPI["AWS Lambda Python 3.12 (API)"]

    LambdaAPI --> S3Media["Amazon S3 (Recetas y Capturas)"]
    LambdaAPI --> Textract["Amazon Textract (OCR)"]
    LambdaAPI --> Bedrock["Amazon Bedrock (Lectura Facil + Vision)"]
    LambdaAPI --> DDB["Amazon DynamoDB (3 Tablas)"]
    LambdaAPI --> Polly["Amazon Polly (Voz Neural Multilingue)"]
    LambdaAPI --> Transcribe["Amazon Transcribe (Confirmacion Voz)"]
    LambdaAPI --> Translate["Amazon Translate (ES / EN / PT / FR)"]

    LambdaAPI --> Scheduler["Amazon EventBridge Scheduler"]
    Scheduler --> SFN["AWS Step Functions (Orquestador Autonomo)"]
    SFN --> LambdaWF["AWS Lambda (Workflow)"]
    LambdaWF --> DDB
    LambdaWF -->|Sin confirmacion a tiempo| SNS["Amazon SNS (Alerta SMS / Email)"]
    LambdaWF -.->|Opcional PSTN| Connect["Amazon Connect"]
    SNS --> UserCaregiver
```

### Flujo de Estados Autónomo (AWS Step Functions)

```mermaid
stateDiagram-v2
    [*] --> TriggerPatientCall: EventBridge Scheduler / Demo
    TriggerPatientCall --> WaitForConfirmation: Estado = RINGING
    WaitForConfirmation --> CheckDoseStatus: Expira waitSeconds
    CheckDoseStatus --> DoseConfirmedSuccess: confirmed == true
    CheckDoseStatus --> EscalateToCaregiver: confirmed == false
    DoseConfirmedSuccess --> [*]
    EscalateToCaregiver --> [*]: Estado = ESCALATED + Alerta SNS
```

### Servicios de AWS utilizados y su justificación

| Servicio AWS | Función exacta en Tomasita |
| :--- | :--- |
| **Amazon CloudFront + S3 (Web)** | Publicación segura por HTTPS de la aplicación web React accesible mediante OAC privado. |
| **Amazon API Gateway (HTTP API) + AWS Lambda** | Backend Python 3.12 serverless sin estado y de costo mínimo (`api_handler` + `workflow_handler`). |
| **Amazon S3 (Media)** | Almacenamiento privado y cifrado (SSE-S3) de fotos de recetas, capturas de cámara y clips de voz. |
| **Amazon Textract** | Extracción OCR de texto en recetas de distintos médicos y etiquetas de cajas farmacéuticas. |
| **Amazon Bedrock (`us.amazon.nova-lite-v1:0`)** | Traducción a **Lectura Fácil**, estructuración de horarios, análisis multi-receta y verificación visual multimodal. |
| **Amazon DynamoDB** | Persistencia en 3 tablas (`Patients`, `Medications`, `DoseEvents` con `PatientIndex`) para historial y estado de tomas. |
| **Amazon EventBridge Scheduler + AWS Step Functions** | **Diferenciador autónomo:** programa tomas diarias, dispara la llamada, espera `waitSeconds` y decide si escalar. |
| **Amazon Polly + Amazon Transcribe** | Voz neural multilingüe para hablarle al adulto mayor y comprensión de respuestas habladas o grabadas por micrófono. |
| **Amazon Translate** | Traducción instantánea de indicaciones y voz del paciente (`ES` / `EN` / `PT` / `FR`) para superar barreras lingüísticas. |
| **Amazon SNS** | Notificación automática al cuidador (Email / SMS + alerta en tiempo real en el Panel Familiar) ante falta de confirmación o SOS. |
| **Amazon Connect** *(opcional)* | Hook listo para llamadas telefónicas salientes reales (`start_outbound_voice_contact`) cuando se configuran credenciales Connect. |

---

## Estructura del Repositorio

```text
├── backend/
│   ├── local_server.py                 # Servidor HTTP local (espejo de API Gateway)
│   ├── requirements.txt                # Dependencia boto3 para modo AWS
│   ├── sample_assets/                  # Imágenes sintéticas para pruebas OCR/Visión
│   ├── src/
│   │   ├── api_core.py                 # Router y lógica de negocio compartida
│   │   ├── config.py                   # Configuración centralizada por variables de entorno
│   │   ├── models.py                   # Modelos de dominio y serialización JSON
│   │   ├── store.py                    # Abstracción dual: LocalJsonStore y DynamoDBStore
│   │   ├── handlers/
│   │   │   ├── api_handler.py          # Handler Lambda para API Gateway HTTP API v2
│   │   │   └── workflow_handler.py     # Handler Lambda para AWS Step Functions
│   │   └── services/                   # Adaptadores S3, Textract, Bedrock, Polly, Transcribe,
│   │                                   # Translate, SNS, Connect, Scheduler y reglas clínicas
│   └── tests/
│       └── test_backend.py             # Suite de 10 pruebas unitarias y de flujo autónomo
├── docs/
│   └── screenshots/                    # Capturas reales de interfaz desktop y móvil
├── frontend/
│   ├── index.html                      # Declaración lang="es", text-scale y Atkinson Hyperlegible
│   ├── public/samples/                 # Muestras visuales sintéticas accesibles en 1 clic
│   └── src/
│       ├── App.tsx                     # Estado global, polling, toasts y regiones aria-live
│       ├── index.css                   # Sistema de diseño accesible, Alto Contraste y @media print
│       ├── utils/                      # Síntesis/grabación de voz (Polly/MediaRecorder) y colores
│       └── components/                 # AccessibilityBar, CaregiverView, PatientView,
│                                       # IncomingCallDialog, PillVerifierDialog, ArchitecturePanel
├── infra/
│   └── template.yaml                   # Plantilla CloudFormation completa (22 recursos AWS)
├── scripts/
│   ├── check_aws_ready.sh              # Preflight para verificar credenciales, IAM y Bedrock
│   ├── deploy_aws.sh                   # Despliegue automatizado completo en 1 comando
│   ├── teardown_aws.sh                 # Limpieza completa de stack y buckets S3
│   └── generate_demo_assets.py         # Generador reproducible de recetas y cajas sintéticas
├── LICENSE                             # Licencia MIT
└── README.md
```

---

## Cómo Ejecutar Localmente (Demo Completa sin Credenciales AWS)

El proyecto soporta **modo dual** (`APP_MODE=local` y `APP_MODE=aws`), ejecutando la misma lógica de negocio, máquina de estados temporizada y datos sintéticos.

### Requisitos previos
- Python 3.12+
- Node.js 20+ y npm

### 1. Levantar el backend local (Terminal 1)
```bash
python3 backend/local_server.py
```
El servidor queda escuchando en `http://localhost:8000` (`mode=local`).

### 2. Levantar el frontend accesible (Terminal 2)
```bash
cd frontend
npm install
npm run dev
```
Abre `http://localhost:5173` en tu navegador (o `http://localhost:5173/?view=patient` para abrir directo en **Modo Paciente**).

### 3. Ejecutar pruebas automatizadas del backend
```bash
python3 -m unittest discover -s backend/tests -v
```
Cubre: cruce multi-receta (4 medicamentos, 2 alertas), confirmación por voz sin escalamiento, timeout automático a `ESCALATED` + alerta SNS, los 3 veredictos del verificador visual, CRUD + reprogramación + recálculo de alertas, traducción multilingüe y handlers de Lambda / Step Functions (`10/10 OK`).

---

## Cómo Desplegar en la Nube de AWS (URL Pública en 1 Comando)

Toda la infraestructura está definida como código en [`infra/template.yaml`](infra/template.yaml).

### Requisitos previos en AWS
1. Instalar **AWS CLI v2** y autenticar tu proyecto con `aws login --region us-east-2 --profile cuidavoz` (o `aws configure`).
2. Contar con acceso habilitado en **Amazon Bedrock** (modelo `us.amazon.nova-lite-v1:0` por defecto, ajustable con `BEDROCK_MODEL_ID`).
3. Opcional: definir `CAREGIVER_EMAIL=tu_correo@ejemplo.com` para suscribir un correo real a **Amazon SNS** (confirmar el enlace de suscripción que envía AWS).

### Verificación previa y despliegue
```bash
# 1. Validar proyecto AWS (perfil cuidavoz en us-east-2), servicios y Bedrock
AWS_PROFILE=cuidavoz AWS_REGION=us-east-2 ./scripts/check_aws_ready.sh

# 2. Desplegar infraestructura en us-east-2 y publicar la web en CloudFront
AWS_PROFILE=cuidavoz AWS_REGION=us-east-2 CAREGIVER_EMAIL="tu_correo@ejemplo.com" ./scripts/deploy_aws.sh
```
Al finalizar, la terminal imprimirá tu **URL Pública HTTPS de CloudFront** (en este despliegue: [`https://dad314wb1jxq5.cloudfront.net`](https://dad314wb1jxq5.cloudfront.net)) lista para entregar en el hackathon y probar desde cualquier dispositivo.

### Limpieza de recursos al finalizar
```bash
./scripts/teardown_aws.sh
```

---

## Accesibilidad, Seguridad Clínica y Privacidad

- **Accesibilidad Real (WCAG 2.2 AA/AAA):**
  - Tipografía **Atkinson Hyperlegible** + **Plus Jakarta Sans**, `<meta name="text-scale" content="scale" />` y unidades `rem`/`em` sin fijar `font-size` en raíz para respetar la escala del sistema operativo.
  - Landmarks semánticos (`<header>`, `<nav>`, `<main>`, `<footer>`), skip link, pestañas con soporte de teclado (`ArrowLeft`/`ArrowRight`/`Home`/`End`), tablas con `<caption>` y `<th scope="col">`, y regiones `aria-live` centralizadas.
  - Modales nativos `<dialog>` con `.showModal()`, `overscroll-behavior: contain`, soporte de **Alto Contraste**, **Texto XL**, `@media (forced-colors: active)` y `@media (prefers-reduced-motion: no-preference)`.
  - Transcripción visible de todo audio reproducido por voz y controles alternativos de voz, grabación y botón.
- **Seguridad clínica en verificación visual:** Si el usuario muestra una pastilla blanca suelta sin empaque ni blíster legible, el verificador **rechaza la confirmación positiva** (`UNCLEAR_LOOSE_PILL`) y solicita mostrar la caja original o avisar a su familiar.
- **Privacidad (regla del Hackathon):** Todos los nombres, folios, recetas y números incluidos son **100% sintéticos/ficticios** (*Doña Rosa Martínez - Ejemplo*). Nunca subas recetas reales con datos personales identificables.

---

## Guion Sugerido para el Video Demo (4:15 min — Límite Estricto < 5:00 min)

1. **[0:00 – 0:40] El problema y por qué no es otro chat:**
   Presenta el reto de adultos mayores con recetas múltiples y explica la diferencia clave frente a un chat pasivo: Tomasita actúa por su cuenta.
2. **[0:40 – 1:35] Panel Cuidador + Cruce de recetas (Textract + Bedrock + DynamoDB):**
   Carga las recetas sintéticas de **Cardiología** y **Endocrinología**, y luego agrega la de **Traumatología (Ibuprofeno)**. Muestra las 2 alertas de interacción entre médicos, cómo suspender Ibuprofeno las limpia al instante y el reporte médico PDF.
3. **[1:35 – 2:30] Modo Paciente + Verificador con Cámara + Traducción:**
   Cambia a **Modo Paciente ("Modo Abuela")**, activa **Alto Contraste / Texto XL**, muestra la traducción instantánea con **Amazon Translate + Polly** y el Verificador Visual con **Caja Losartán (`MATCH`)**, **Caja Ibuprofeno (`MISMATCH`)** y **Pastilla suelta (`UNCLEAR_LOOSE_PILL`)**.
4. **[2:30 – 3:35] El momento WOW — Llamada Autónoma + Escalamiento SNS (EventBridge + Step Functions):**
   Dispara la llamada autónoma (ventana demo de 20s):
   - Primero muestra la llamada entrante con voz en español y confirmación hablada *"Sí, ya la tomé"*.
   - Luego dispara otra toma y déjala vencer sin responder para mostrar cómo **Step Functions** cambia el estado a `ESCALATED` y envía la alerta real en **Amazon SNS**.
5. **[3:35 – 4:15] Arquitectura AWS y cierre:**
   Muestra la pestaña de **Arquitectura AWS (Telemetría en Vivo)**, los diagramas en GitHub y la URL pública desplegada en AWS CloudFront.
