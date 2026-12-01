import type { Locale } from "@/lib/locale";
import type { PolicyDoc } from "@/lib/policy-docs";

const faqEn: PolicyDoc = {
  title: "FAQ",
  description:
    "Answers about Over Drive projects, the client portal, pricing, payments, revisions, ownership, and support.",
  sections: [
    {
      heading: "",
      paragraphs: [
        "This page is the longer answer behind Learn More. It explains how Over Drive IO (“Over Drive,” “we,” “us”) works with clients on websites, dashboards, CRMs, apps, software, branding, and support. It follows our published Privacy Policy, Terms, billing & refunds, and Onboarding, maintenance & support policy. If this page and a signed project agreement differ, the signed agreement controls, subject to applicable law.",
      ],
    },
    {
      heading: "Projects and the client portal",
      part: true,
      paragraphs: [
        "These answers cover what we build, how a project starts, and what you can follow in the client portal.",
      ],
    },
    {
      heading: "What does Over Drive build?",
      paragraphs: [
        "We design and build websites, dashboards, CRMs, apps, custom software, and brand and interface work, plus the support named in your proposal. Examples and starting prices on the site show the kind of work we do. Only the deliverables written into your accepted scope are part of your project price.",
      ],
    },
    {
      heading: "How does a project start?",
      paragraphs: ["A typical project moves through four steps. Nothing is charged for browsing the site."],
      items: [
        "Tell us the idea: goals, requirements, and references.",
        "Review a written quote with the scope, price, and timeline.",
        "Sign the agreement, pay the deposit, and send materials and access.",
        "Approve the work. We then launch and hand the project over.",
      ],
    },
    {
      heading: "What is the client portal?",
      paragraphs: [
        "The client portal is one place to follow an active project. Depending on the engagement, it holds files, invoices, milestones, and feedback so those updates are not scattered across email. Sign in from the site when your project is connected. The portal shows status. It does not replace the signed agreement or the invoice.",
      ],
    },
    {
      heading: "Who can purchase services?",
      paragraphs: [
        "You must be at least 18 and able to enter the agreement. If you act for a business, you need authority to bind it. Provide accurate contact, billing, and project information. Use the website and the services lawfully. Do not attempt unauthorized access, send malware, disrupt the service, or submit work you do not have rights to use.",
      ],
    },
    {
      heading: "Pricing, deposits, and revisions",
      part: true,
      paragraphs: [
        "Prices published on the site are starting points for a defined scope. The accepted proposal is the price that applies to your project.",
      ],
    },
    {
      heading: "Are the prices on the site final?",
      paragraphs: [
        "No. A starting price is not a promise that every project qualifies for that number. Hosting, domains, business email, databases, paid software, premium assets, API usage, and ad spend are billed separately unless the proposal includes them. Applicable taxes and other separate costs are identified before the related purchase. We ask before committing your funds to an extra third-party charge.",
      ],
    },
    {
      heading: "When is the deposit due, and what does it cover?",
      paragraphs: [
        "Unless the signed agreement says otherwise, a 50% deposit is due before onboarding and development begin. The deposit is an advance payment credited toward the project. It is not an automatic forfeiture if the project later pauses. The remaining 50% is due after final approval and before launch or final handoff. A different milestone schedule has to be agreed in writing.",
      ],
    },
    {
      heading: "How can I pay?",
      paragraphs: [
        "Invoices may be paid by Zelle, Stripe through the Over Drive portal, Cash App, PayPal, or Venmo, as the invoice states. Use only payment instructions on our official invoice or in a message you can verify. Contact us before sending money if those instructions change unexpectedly. Enter card details on the provider’s own site. Do not send full card numbers, passwords, or recovery codes by email or through a project form.",
      ],
    },
    {
      heading: "How long does a project take?",
      paragraphs: [
        "A 3–5 business day turnaround applies only to qualifying scopes. The clock starts after we have the signed agreement, the cleared deposit, complete content, and the access the work needs. Larger or more complex projects get their own timeline. Business days are Monday through Friday, excluding holidays Over Drive observes. Late content, feedback, payments, verification, or a third-party issue can move the date. We tell you when a material date changes.",
      ],
    },
    {
      heading: "How many revisions are included?",
      paragraphs: [
        "Three revision rounds inside the approved scope are included, unless the proposal says otherwise. Send each round as one consolidated list. Each extra round is $25 and needs approval before we start. New pages, features, integrations, or a redesign are a separate written quote. A defect is a failure to meet the agreed specification. A new preference is not a defect. Silence after a review request is not automatic final approval.",
      ],
    },
    {
      heading: "Accounts, ownership, and privacy",
      part: true,
      paragraphs: [
        "You keep your accounts. We use access only to do the work you approved, and we coordinate removal of that access at handoff or when the project ends.",
      ],
    },
    {
      heading: "Who owns the accounts and the finished work?",
      paragraphs: [
        "You keep ownership and recovery of your domains, hosting, repositories, databases, and payment accounts, unless a written agreement says otherwise. Create a project Gmail that you own, and invite us with the access the platform supports. Do not hand over account ownership.",
        "When the project is paid in full, we assign to you the rights we own in the custom final deliverables made specifically for that project, unless the agreement says otherwise. Pre-existing tools, reusable components, working files outside the scope, and third-party materials stay excluded. For components we retain and embed in paid deliverables, you receive a perpetual, nonexclusive license to use, modify, and transfer them as part of those deliverables. Third-party licenses still apply.",
      ],
    },
    {
      heading: "Who owns the content I send?",
      paragraphs: [
        "You keep ownership of logos, copy, images, and other materials you provide. You give us permission to use them as needed to do the project, including sharing them with people and providers who are authorized to work on it. You are responsible for having the rights to those files and for their accuracy. Send final approved versions in one organized folder.",
      ],
    },
    {
      heading: "How is personal information handled?",
      paragraphs: [
        "The Privacy Policy is the full account of what we collect and why. That can include contact details, project materials, the account access needed for the work, payment status from the payment service, and technical logs. We do not want sensitive personal information unless we have agreed on a purpose and a way to receive it. If your information sits in a system we built for another client, contact that business first. Privacy requests go to admin@overdriveio.com.",
      ],
    },
    {
      heading: "Will my project appear in your portfolio?",
      paragraphs: [
        "Public use of your screenshots, logo, or a testimonial needs your permission, unless the project agreement already allows it.",
      ],
    },
    {
      heading: "Support, cancellation, and contact",
      part: true,
      paragraphs: [
        "Support after launch and any refund follow the plan you bought and the Cancellation & Refund Policy. This FAQ does not add a free support period.",
      ],
    },
    {
      heading: "Is support included after launch?",
      paragraphs: [
        "A one-time project does not include unlimited or indefinite maintenance. Any included support window, response time, monitoring, or backup has to be written into the proposal. A covered defect is a reproducible failure of the delivered work to meet the agreed specification. New features, redesigns, migrations, and work caused by unauthorized changes or a third-party platform change may need a separate quote. We explain the charge and get approval before billable work. The $25 extra revision price is for project revision rounds. It is not a flat rate for later maintenance.",
        "Email admin@overdriveio.com, or use the channel named in your plan. Include the business and project name, the URL or feature, the steps to reproduce the issue, and screenshots with sensitive information removed. Mark an outage or a suspected security incident as urgent. Unless a plan says otherwise, support runs during regular business operations and is not a 24/7 emergency service. A reply target is not a promise that the issue will be resolved in that window.",
      ],
    },
    {
      heading: "Can I cancel, and when is a refund available?",
      paragraphs: [
        "Email admin@overdriveio.com with your name, business name, invoice or project reference, and a clear cancellation request. You do not need to give a reason. If an online subscription has a cancel control in the portal, you can use that too.",
        "If no work has started and no approved nonrecoverable expense has been committed, payments for that project are refundable in full. After work has started, we stop further avoidable work. The refund is what you paid, minus the reasonable value of completed authorized work and approved nonrecoverable expenses. We do not charge the rest of the project price only because you cancel. After the work is finished, approved, and delivered, a change of mind does not by itself create a refund. That does not limit remedies for nonperformance, a material defect, or other rights the law gives you.",
        "We aim to review a complete request within 5 business days and start an approved refund within 10 business days after the amount is set, or sooner where the law requires it. Refunds normally return to the original payment method. Cancelling Over Drive does not cancel a subscription you pay to a domain, email, or hosting provider directly.",
      ],
    },
    {
      heading: "What happens if a project goes quiet?",
      paragraphs: [
        "If essential materials, access, or feedback are missing, we may pause the project and tell you how the schedule changes. We do not automatically keep the deposit because a project is inactive. Before we close an inactive project, we send written notice and give at least 10 business days to respond. Payments are then reconciled under the Cancellation & Refund Policy. Restarting needs an agreed scope, schedule, and price.",
      ],
    },
    {
      heading: "How do I reach Over Drive?",
      paragraphs: [
        "Over Drive IO. Website: www.overdriveio.com. Email: admin@overdriveio.com. Phone: 347.822.0528. For a billing question, include the invoice number and the amount. The full policies linked at the bottom of this page are the detailed versions of the answers above.",
      ],
    },
  ],
};

const faqEs: PolicyDoc = {
  title: "Preguntas frecuentes",
  description:
    "Respuestas sobre proyectos de Over Drive, el portal de clientes, precios, pagos, revisiones, propiedad y soporte.",
  sections: [
    {
      heading: "",
      paragraphs: [
        "Esta página es la respuesta larga de Saber más. Explica cómo Over Drive IO (“Over Drive”, “nosotros”) trabaja con clientes en sitios, paneles, CRMs, apps, software, marca y soporte. Sigue la política de privacidad, los términos, facturación y reembolsos, y la política de incorporación, mantenimiento y soporte. Si esta página y un acuerdo de proyecto firmado difieren, manda el acuerdo firmado, sujeto a la ley aplicable.",
      ],
    },
    {
      heading: "Proyectos y el portal de clientes",
      part: true,
      paragraphs: [
        "Estas respuestas cubren lo que construimos, cómo empieza un proyecto y qué puedes seguir en el portal.",
      ],
    },
    {
      heading: "¿Qué construye Over Drive?",
      paragraphs: [
        "Diseñamos y construimos sitios, paneles, CRMs, apps, software a medida y trabajo de marca e interfaz, más el soporte que nombre la propuesta. Los ejemplos y los precios iniciales del sitio muestran el tipo de trabajo. Solo los entregables escritos en el alcance aceptado forman parte del precio del proyecto.",
      ],
    },
    {
      heading: "¿Cómo empieza un proyecto?",
      paragraphs: ["Un proyecto típico sigue cuatro pasos. Navegar el sitio no genera un cargo."],
      items: [
        "Cuéntanos la idea: metas, requisitos y referencias.",
        "Revisa una cotización escrita con el alcance, el precio y el plazo.",
        "Firma el acuerdo, paga el depósito y envía materiales y accesos.",
        "Aprueba el trabajo. Entonces lanzamos y entregamos el proyecto.",
      ],
    },
    {
      heading: "¿Qué es el portal de clientes?",
      paragraphs: [
        "El portal de clientes es un solo lugar para seguir un proyecto activo. Según el trabajo, reúne archivos, facturas, hitos y comentarios para que esas novedades no queden repartidas en el correo. Entra desde el sitio cuando tu proyecto esté conectado. El portal muestra el estado. No reemplaza el acuerdo firmado ni la factura.",
      ],
    },
    {
      heading: "¿Quién puede contratar servicios?",
      paragraphs: [
        "Debes tener al menos 18 años y capacidad para celebrar el acuerdo. Si actúas por una empresa, necesitas autoridad para obligarla. Da datos de contacto, facturación y proyecto que sean correctos. Usa el sitio y los servicios de forma lícita. No intentes un acceso no autorizado, no envíes malware, no interrumpas el servicio y no encargues un trabajo sobre el que no tengas derechos.",
      ],
    },
    {
      heading: "Precios, depósitos y revisiones",
      part: true,
      paragraphs: [
        "Los precios publicados son puntos de partida para un alcance definido. La propuesta aceptada es el precio que aplica a tu proyecto.",
      ],
    },
    {
      heading: "¿Los precios del sitio son finales?",
      paragraphs: [
        "No. Un precio inicial no promete que todo proyecto califique para esa cifra. El hosting, los dominios, el correo del negocio, las bases de datos, el software de pago, los recursos premium, el uso de API y la publicidad se cobran aparte, salvo que la propuesta los incluya. Los impuestos y otros costos aparte se identifican antes de la compra relacionada. Pedimos aprobación antes de comprometer tus fondos en un cargo extra de un tercero.",
      ],
    },
    {
      heading: "¿Cuándo se paga el depósito y qué cubre?",
      paragraphs: [
        "Salvo que el acuerdo firmado diga otra cosa, el depósito del 50% se debe antes de empezar la incorporación y el desarrollo. El depósito es un anticipo acreditado al proyecto. No se pierde de forma automática si el proyecto se pausa después. El 50% restante se debe después de la aprobación final y antes del lanzamiento o la entrega final. Un calendario de hitos distinto tiene que acordarse por escrito.",
      ],
    },
    {
      heading: "¿Cómo puedo pagar?",
      paragraphs: [
        "Las facturas pueden pagarse por Zelle, Stripe en el portal de Over Drive, Cash App, PayPal o Venmo, según indique la factura. Usa solo las instrucciones de nuestra factura oficial o de un mensaje que puedas verificar. Contáctanos antes de enviar dinero si esas instrucciones cambian de forma inesperada. Ingresa los datos de la tarjeta en el sitio del proveedor. No envíes el número completo de la tarjeta, contraseñas ni códigos de recuperación por correo o por un formulario del proyecto.",
      ],
    },
    {
      heading: "¿Cuánto tarda un proyecto?",
      paragraphs: [
        "Un plazo de 3 a 5 días hábiles aplica solo a alcances que califiquen. El reloj empieza cuando tenemos el acuerdo firmado, el depósito acreditado, el contenido completo y los accesos que el trabajo necesita. Los proyectos más grandes o más complejos tienen su propio calendario. Los días hábiles son de lunes a viernes, sin los festivos que observa Over Drive. Un retraso en el contenido, los comentarios, los pagos, la verificación o un tercero puede mover la fecha. Avisamos cuando cambia una fecha importante.",
      ],
    },
    {
      heading: "¿Cuántas revisiones van incluidas?",
      paragraphs: [
        "Van incluidas tres rondas de revisión dentro del alcance aprobado, salvo que la propuesta diga otra cosa. Cada ronda se envía como una sola lista. Cada ronda extra cuesta $25 y necesita aprobación antes de empezar. Páginas nuevas, funciones, integraciones o un rediseño son una cotización escrita aparte. Un defecto es un fallo frente a la especificación acordada. Una preferencia nueva no es un defecto. El silencio después de pedir una revisión no es una aprobación final automática.",
      ],
    },
    {
      heading: "Cuentas, propiedad y privacidad",
      part: true,
      paragraphs: [
        "Tus cuentas siguen siendo tuyas. Usamos el acceso solo para hacer el trabajo aprobado, y coordinamos quitar ese acceso en la entrega o cuando termina el proyecto.",
      ],
    },
    {
      heading: "¿Quién es dueño de las cuentas y del trabajo terminado?",
      paragraphs: [
        "Conservas la propiedad y la recuperación de tus dominios, hosting, repositorios, bases de datos y cuentas de pago, salvo que un acuerdo escrito diga otra cosa. Crea un Gmail del proyecto que sea tuyo e invítanos con el acceso que permita la plataforma. No entregues la propiedad de la cuenta.",
        "Cuando el proyecto está pagado por completo, te cedemos los derechos que tengamos sobre los entregables finales a medida hechos específicamente para ese proyecto, salvo que el acuerdo diga otra cosa. Quedan fuera las herramientas previas, los componentes reutilizables, los archivos de trabajo fuera del alcance y los materiales de terceros. Para los componentes que conservemos e incorporemos en entregables pagados, recibes una licencia perpetua y no exclusiva para usarlos, modificarlos y transferirlos como parte de esos entregables. Las licencias de terceros siguen aplicando.",
      ],
    },
    {
      heading: "¿Quién es dueño del contenido que envío?",
      paragraphs: [
        "Conservas la propiedad de logos, textos, imágenes y otros materiales que entregas. Nos das permiso para usarlos en lo necesario para hacer el proyecto, incluso compartirlos con personas y proveedores autorizados a trabajar en él. Eres responsable de tener los derechos sobre esos archivos y de que sean correctos. Envía las versiones finales aprobadas en una sola carpeta ordenada.",
      ],
    },
    {
      heading: "¿Cómo se trata la información personal?",
      paragraphs: [
        "La política de privacidad es el relato completo de lo que recogemos y por qué. Puede incluir datos de contacto, materiales del proyecto, el acceso a cuentas que el trabajo necesite, el estado del pago que informe el servicio de pago y registros técnicos. No queremos información personal sensible salvo que hayamos acordado un fin y una forma de recibirla. Si tu información está en un sistema que construimos para otro cliente, contacta primero a ese negocio. Las solicitudes de privacidad van a admin@overdriveio.com.",
      ],
    },
    {
      heading: "¿Mi proyecto aparecerá en el portafolio?",
      paragraphs: [
        "El uso público de tus capturas, tu logo o un testimonio necesita tu permiso, salvo que el acuerdo del proyecto ya lo permita.",
      ],
    },
    {
      heading: "Soporte, cancelación y contacto",
      part: true,
      paragraphs: [
        "El soporte después del lanzamiento y cualquier reembolso siguen el plan que compraste y la política de cancelación y reembolsos. Estas preguntas no agregan un período de soporte gratis.",
      ],
    },
    {
      heading: "¿El soporte va incluido después del lanzamiento?",
      paragraphs: [
        "Un proyecto de una sola vez no incluye mantenimiento ilimitado ni indefinido. Cualquier ventana de soporte, tiempo de respuesta, monitoreo o respaldo tiene que estar escrito en la propuesta. Un defecto cubierto es un fallo reproducible del trabajo entregado frente a la especificación acordada. Funciones nuevas, rediseños, migraciones y el trabajo causado por cambios no autorizados o por un cambio de una plataforma de terceros pueden necesitar una cotización aparte. Explicamos el cargo y pedimos aprobación antes del trabajo facturable. El precio de $25 por revisión extra es para las rondas del proyecto. No es una tarifa plana para el mantenimiento posterior.",
        "Escribe a admin@overdriveio.com, o usa el canal que nombre tu plan. Incluye el negocio y el nombre del proyecto, la URL o la función, los pasos para reproducir el problema y capturas sin información sensible. Marca como urgente una caída o un posible incidente de seguridad. Salvo que un plan diga otra cosa, el soporte corre en el horario habitual de trabajo y no es un servicio de emergencia de 24 horas. Un plazo de respuesta no promete que el problema quede resuelto en esa ventana.",
      ],
    },
    {
      heading: "¿Puedo cancelar y cuándo hay reembolso?",
      paragraphs: [
        "Escribe a admin@overdriveio.com con tu nombre, el nombre del negocio, la referencia de la factura o del proyecto y una solicitud clara de cancelación. No hace falta dar un motivo. Si una suscripción en línea tiene un control de cancelación en el portal, también puedes usarlo.",
        "Si no ha empezado el trabajo y no hay un gasto no recuperable aprobado y comprometido, los pagos de ese proyecto se reembolsan por completo. Después de empezar, detenemos el trabajo evitable que aún no se haya hecho. El reembolso es lo pagado, menos el valor razonable del trabajo autorizado ya hecho y de los gastos no recuperables aprobados. No cobramos el resto del precio del proyecto solo porque canceles. Cuando el trabajo está terminado, aprobado y entregado, un cambio de opinión no crea por sí solo un reembolso. Eso no limita los remedios por incumplimiento, un defecto material u otros derechos que dé la ley.",
        "Buscamos revisar una solicitud completa en 5 días hábiles e iniciar un reembolso aprobado en 10 días hábiles después de fijar el monto, o antes si la ley lo exige. Los reembolsos normalmente vuelven al método de pago original. Cancelar Over Drive no cancela una suscripción que pagas directamente a un proveedor de dominio, correo o hosting.",
      ],
    },
    {
      heading: "¿Qué pasa si un proyecto se detiene?",
      paragraphs: [
        "Si faltan materiales, accesos o comentarios esenciales, podemos pausar el proyecto y decirte cómo cambia el calendario. No nos quedamos con el depósito de forma automática porque un proyecto esté inactivo. Antes de cerrar un proyecto inactivo, enviamos un aviso escrito y damos al menos 10 días hábiles para responder. Los pagos se concilian entonces según la política de cancelación y reembolsos. Reanudar exige un alcance, un calendario y un precio acordados.",
      ],
    },
    {
      heading: "¿Cómo contacto a Over Drive?",
      paragraphs: [
        "Over Drive IO. Sitio: www.overdriveio.com. Correo: admin@overdriveio.com. Teléfono: 347.822.0528. Para una pregunta de facturación, incluye el número de factura y el monto. Las políticas enlazadas al pie de esta página son la versión detallada de las respuestas de arriba.",
      ],
    },
  ],
};

export function faqContent(locale: Locale) {
  return locale === "es" ? faqEs : faqEn;
}
