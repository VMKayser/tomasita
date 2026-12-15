# Tomasita — Cuidador Autónomo de Medicación por Voz y Visión

![Reto 3: Impacto Social](https://img.shields.io/badge/Hackathon_AWS-Reto_3%3A_Impacto_Social-dc2626?style=for-the-badge)
![AWS Serverless](https://img.shields.io/badge/AWS_Serverless-10_Servicios-0f4c81?style=for-the-badge)
![Accesibilidad](https://img.shields.io/badge/Accesibilidad-WCAG_2.2_AA%2FAAA-059669?style=for-the-badge)
![Stack](https://img.shields.io/badge/Python_3.12_+_React_TS-0d9488?style=for-the-badge)
![License: MIT](https://img.shields.io/badge/License-MIT-334155?style=for-the-badge)

> **Hackathon AWS desde Cero (Código Facilito + AWS) — Reto 3: Impacto Social**
>
> *Un chat de IA responde y ahí termina. **Tomasita** protege al adulto mayor antes y después de la consulta: **frena automáticamente medicamentos peligrosos o incompletos**, **funciona sin fricción en celulares básicos (`360 px`)** y prepara con 1 clic una **Hoja para el médico** imprimible o lista para compartir, además de confirmar por voz, cámara y escalamiento familiar en AWS.*

---

## Entregables del Hackathon

- **Repositorio GitHub:** [`https://github.com/VMKayser/tomasita`](https://github.com/VMKayser/tomasita)
- **Demo web pública en AWS (CloudFront HTTPS):** [`https://dad314wb1jxq5.cloudfront.net`](https://dad314wb1jxq5.cloudfront.net) *(Desplegado en región `us-east-2`)*
- **Video de presentación (máx. 5:00 min):** *Pendiente de adjuntar enlace final*

---

## Vistas Principales de la Aplicación

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Panel del cuidador</h3>
      <p>Consolidación multi-médico, revisión previa de recetas pegadas o fotografiadas, bloqueo de riesgos críticos, conteo unificado de alertas y acceso rápido a la <strong>Hoja para el médico</strong>.</p>
      <img src="docs/screenshots/panel-cuidador.png" alt="Panel del cuidador de Tomasita" width="100%" />
    </td>
    <td width="50%" valign="top">
      <h3>Revisión de seguridad clínica</h3>
      <p>Explica en lenguaje sencillo para qué sirve cada medicina y detecta sobredosis, riesgos geriátricos AGS Beers 2023 y dosis olvidadas sin jerga técnica en pantallas diarias.</p>
      <img src="docs/screenshots/auditoria-rag.png" alt="Revisión de seguridad de Tomasita" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="65%" valign="top">
      <h3>Historial visual y Hoja para el médico</h3>
      <p>Registro fotográfico cronológico de cajas verificadas, archivo de recetas e impresión limpia de la <strong>Hoja para el médico</strong> con copiado de resumen en texto.</p>
      <img src="docs/screenshots/historial-fotos.png" alt="Historial visual con fotos verificadas y hoja para el médico de Tomasita" width="100%" />
    </td>
    <td width="35%" valign="top">
      <h3>Modo Paciente</h3>
      <p>Botón fijo de ayuda arriba, próxima toma prioritaria, <strong>Texto XL real (1,45×)</strong>, <strong>Alto Contraste</strong>, acceso del cuidador protegido con PIN (<code>1234</code>) y confirmación en 1 toque.</p>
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
| **Seguridad visual** | Puede adivinar si ve una tableta suelta o caja de otra dosis | **Regla estricta**: rechaza pastillas sueltas (`UNCLEAR_LOOSE_PILL`), cajas de otra dosis en mg (`MISMATCH`) o etiquetas sin mg (`DOSE_UNCONFIRMED`) |
| **Bloqueo preventivo** | Entrega texto informativo y no detiene tomas riesgosas | **Freno clínico real**: medicinas con riesgo grave o datos incompletos quedan en `PENDING_REVIEW` / `ON_HOLD` sin llamadas hasta que el familiar las apruebe |
| **Celular básico y consulta médica** | Solo texto web continuo | **360 px sin scroll horizontal** (`Lexend` sin cero tachado, tablas en tarjetas, Texto XL real `1,45×`) + **Hoja para el médico** imprimible en 1 clic |

---

## Casos de Uso Principales

1. **Consolidación multi-médico, pantalla de revisión previa y bloqueo de riesgos:**
   Al pegar texto libre o subir una receta, Tomasita abre primero una **pantalla de revisión** (`/api/prescriptions/preview`) que señala qué no pudo leerse (`No pude leer: ...`) y jamás inventa médico, horario ni color de caja. Cualquier medicina con riesgo crítico (p. ej. sobredosis de Ibuprofeno 3,200 mg/día o criterio Beers con Diazepam) o duplicidad (*Losartán + Enalapril*) queda en pausa (`PENDING_REVIEW` / `ON_HOLD`) sin llamadas hasta aprobación explícita del cuidador.
2. **Revisión de seguridad clínica (16 guías médicas verificadas y dosis olvidadas):**
   Con base en **Criterios AGS Beers® 2023**, **OMS Medicación sin Daño** y fichas técnicas (incluyendo `KB-GUIDE-003` para dosis olvidadas), explica **para qué sirve cada medicina** y responde preguntas puntuales de forma breve sin tecnicismos en la interfaz diaria.
3. **Verificación visual de dosis en mg, confirmación con ventana y deshacer:**
   El verificador por cámara distingue concentraciones distintas del mismo fármaco (*Ibuprofeno 400 mg* vs *800 mg* → `MISMATCH`), bloquea confirmar tomas futuras fuera de ventana, registra autor y hora (`confirmed_by`), ofrece **Deshacer** (`/api/doses/{id}/undo-confirm`) y trata pautas *"si hay dolor"* como `AS_NEEDED` sin llamada automática.
4. **Modo Paciente blindado y celular básico (`360 px`):**
   Oculta controles de administración (`Cargar Demo`, `Reiniciar`) detrás de **Acceso cuidador** (PIN demo `1234`), mantiene arriba la barra fija **Necesito ayuda**, organiza el día en lista vertical con horarios humanos (*"8:00 de la mañana"*) y si la medicina está en pausa muestra **"Llamar a mi familiar"** como única acción principal.
5. **Hoja para el médico lista para imprimir o copiar:**
   Reúne en 1 hoja datos del paciente, adherencia del día, medicamentos activos/en pausa, alertas de seguridad, últimas verificaciones y líneas de notas para llevar a consulta PDF o copiar en texto plano por WhatsApp.

---

## Arquitectura Serverless en AWS

```mermaid
flowchart TB
    UserCaregiver["Cuidador / Familia (Web)"] --> CF["Amazon CloudFront + S3 Web"]
    UserPatient["Adulto Mayor - Modo Paciente"] --> CF
    CF --> APIGW["Amazon API Gateway (HTTP API v2)"]
    APIGW --> LambdaAPI["AWS Lambda Python 3.12 (API)"]

    LambdaAPI --> S3Media["Amazon S3 (Recetas, Cajas e Historial)"]
    LambdaAPI --> S3KB["Amazon S3 (Base Clinica RAG - OMS / Beers 2023)"]
    LambdaAPI --> Textract["Amazon Textract (OCR)"]
    LambdaAPI --> Bedrock["Amazon Bedrock (Lectura Facil, RAG y Vision)"]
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
| **Amazon S3 (Media + Base RAG)** | Almacenamiento privado y cifrado (SSE-S3) de fotos de recetas/cajas (URLs prefirmadas en historial), clips de voz y la base clínica RAG (`knowledge-base/clinical_vademecum.json`). |
| **Amazon Textract** | Extracción OCR de texto en recetas de distintos médicos y etiquetas de cajas farmacéuticas. |
| **Amazon Bedrock (`us.amazon.nova-lite-v1:0` + `titan-embed-text-v2:0`)** | Traducción a **Lectura Fácil**, RAG clínico híbrido para explicar tratamientos y prevenir negligencias/sobredosis, y verificación visual multimodal. |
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
│   ├── knowledge_base/
│   │   └── clinical_vademecum.json     # 16 documentos clínicos RAG (OMS + AGS Beers 2023 + AEMPS + KB-GUIDE-003)
│   ├── local_server.py                 # Servidor HTTP local (espejo de API Gateway)
│   ├── requirements.txt                # Dependencia boto3 para modo AWS
│   ├── sample_assets/                  # 10 imágenes sintéticas (4 recetas + 6 cajas/pastilla)
│   ├── src/
│   │   ├── api_core.py                 # Router, /api/prescriptions/preview, hold/approve, undo-confirm y RAG
│   │   ├── config.py                   # Configuración centralizada por variables de entorno
│   │   ├── models.py                   # Modelos de dominio y serialización JSON
│   │   ├── store.py                    # Abstracción dual: LocalJsonStore y DynamoDBStore con tolerancia de esquema
│   │   ├── handlers/
│   │   │   ├── api_handler.py          # Handler Lambda para API Gateway HTTP API v2
│   │   │   └── workflow_handler.py     # Handler Lambda para AWS Step Functions
│   │   └── services/                   # Adaptadores S3, Textract, Bedrock, RAG Clínico, Polly, Transcribe,
│   │                                   # Translate, SNS, Connect, Scheduler y reglas de interacción
│   └── tests/
│       └── test_backend.py             # Suite de 19 pruebas unitarias, seguridad clínica y privacidad
├── docs/
│   └── screenshots/                    # Capturas reales de interfaz desktop y móvil
├── frontend/
│   ├── index.html                      # Declaración lang="es", theme-color, text-scale y tipografía Lexend
│   ├── public/samples/                 # Muestras visuales sintéticas accesibles en 1 clic
│   └── src/
│       ├── App.tsx                     # Estado global, toasts top-center popover, deshacer y regiones aria-live
│       ├── index.css                   # Sistema WCAG AA/AAA, tarjetas móviles 360px, Texto XL em y @media print
│       ├── utils/                      # formatters (hora humana/fecha), voz, compresión foto y colores de caja
│       └── components/                 # AccessibilityBar (PIN), CaregiverView, CaregiverDialogs, DoctorSheet,
│                                       # PatientView, IncomingCallDialog, PillVerifierDialog, ArchitecturePanel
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
Cubre **19 casos automatizados (`19/19 OK`)**: revisión previa (`/api/prescriptions/preview`) sin inventar médico ni caja, bloqueo preventivo (`PENDING_REVIEW` / `ON_HOLD`) hasta aprobación explícita, cruce multi-receta (*Losartán + Enalapril* e *Ibuprofeno*), auditoría clínica (sobredosis `3,200 mg/día`, Beers 2023 y citas `[KB-...]`), respuestas cortas de 2 líneas para dosis olvidadas (`KB-GUIDE-003`), cámara estricta por mg (`400 mg` vs `800 mg` → `MISMATCH`), pautas *"si hay dolor"* (`AS_NEEDED` sin llamadas), validación de ventana + `Deshacer`, privacidad sin ID de proyecto ni `s3://` expuestos, y handlers Lambda / Step Functions.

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

- **Accesibilidad Real (WCAG 2.2 AA/AAA y celulares básicos):**
  - Tipografía **Lexend** (con dígito `0` claro sin barra diagonal que confunda dosis u horas) + **Plus Jakarta Sans**, `<meta name="text-scale" content="scale" />` y escalado real **Texto XL (`1,45em`)** sin cortes ni desbordamiento horizontal en pantallas desde `360 px`.
  - Contraste verificado ≥ 4,5:1 en botones verdes (`#047857` en claro y `#34d399` con texto negro en Alto Contraste) y rojos (`#b91c1c` y `#991b1b`), tablas que se transforman automáticamente en tarjetas apiladas en móvil (`@container` + `@media`), y notificaciones superiores centradas (`popover="manual"`) que nunca tapan botones.
- **Transparencia operativa en AWS:** En la pestaña **Arquitectura técnica (AWS)** se muestra con honestidad cuándo Textract, Translate, Transcribe o Bedrock operan en respaldo determinístico bajo restricciones de cuota del plan gratuito del proyecto AWS, mientras CloudFront, API Gateway, Lambda, S3, DynamoDB, Step Functions, EventBridge Scheduler, SNS y Polly corren en vivo (`us-east-2`), usando un perfil único compartido de demostración (`Doña Rosa`).
- **Privacidad y seguridad:** Todos los nombres, folios, recetas y números incluidos son **100% sintéticos** y la API omite rutas internas S3 o identificadores del proyecto AWS.

---

## Guion Sugerido para el Video Demo (4:30 min — Límite Estricto < 5:00 min)

1. **[0:00 – 0:40] El problema y por qué no es otro chat:**
   Presenta el reto de adultos mayores con recetas múltiples y explica la diferencia clave frente a un chat pasivo: Tomasita actúa por su cuenta.
2. **[0:40 – 1:45] Panel Cuidador + Guardián Clínico RAG (S3 + Textract + Bedrock + DynamoDB):**
   Muestra el escenario precargado (Cardiología, Endocrinología e historial con fotos verificadas), suma **Traumatología (Ibuprofeno 400 mg)** y la **Prueba de Negligencia / Sobredosis**. En **Guardián RAG Clínico**, muestra la explicación en Lectura Fácil (*¿Para qué sirve?*), las alertas críticas de sobredosis (3,200 mg/día) y AGS Beers 2023 con citas S3 `[KB-...]`, y el consultor interactivo con voz Amazon Polly.
3. **[1:45 – 2:45] Modo Paciente accesible + 1 toque sin voz forzada + Verificador con Cámara:**
   Cambia a **Modo Paciente ("Modo Abuela")**, muestra *"¿Para qué te sirve esta medicina?"*, confirma una toma **con 1 solo toque sin hablar**, cambia idioma con **Amazon Translate + Polly** y prueba el **Verificador Visual** con **Caja Losartán (`MATCH`)**, **Caja Ibuprofeno (`MISMATCH`)** y **Pastilla suelta (`UNCLEAR_LOOSE_PILL`)** quedando las fotos en **Historial con Fotos**.
4. **[2:45 – 3:45] El momento WOW — Llamada Autónoma + Escalamiento SNS (EventBridge + Step Functions):**
   Dispara la llamada autónoma (ventana demo de 20s):
   - Primero muestra la llamada entrante con voz en español y confirmación directa o hablada *"Sí, ya la tomé"*.
   - Luego dispara otra toma y déjala vencer sin responder para mostrar cómo **Step Functions** cambia el estado a `ESCALATED` y envía la alerta real en **Amazon SNS**.
5. **[3:45 – 4:30] Arquitectura AWS y cierre:**
   Muestra la pestaña **Arquitectura AWS (Telemetría en Vivo)**, los diagramas en GitHub (`https://github.com/VMKayser/tomasita`) y la URL pública desplegada en AWS CloudFront.
