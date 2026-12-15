Para monetizar con precios bajos al inicio y escalar, la clave no es solo el precio, sino la fidelidad de los "Early Adopters". Aquí tienes la estrategia detallada, directa y sin filtros.
Fase 1: El Gancho (Precio de Lanzamiento)
El objetivo aquí es validar el bot y cubrir los gastos básicos (luz de la PC y proxies para evitar baneos de YouTube).
 * Tier Único: "Fundador / Beta Tester" - $1.50 o $2.00 USD/mes (se vende a $3 USD/mes, ver shared/links.ts).
 * Beneficios (los que el código cumple hoy, ver /perks view y utils/perksEmbed.ts):
   * 24/7 en el canal, audio a 256 kbps (el tope real del encoder), sin límite de duración por canción.
   * Cola prioritaria: hasta 10 de sus canciones a la vez pasan delante de las que esperan de otros oyentes; el resto de una playlist larga entra al final (utils/queueOrder.ts).
   * Cola de hasta 1.000 canciones (en servidores con límite de 500 o más) y hasta 500 playlists guardadas de 1.000 canciones cada una.
   * AI DJ: 50 pedidos por día por servidor.
   * Los filtros de audio (/effects) son gratis para todos: no venderlos como beneficio.
   * Rol Exclusivo: Un rol en el servidor de Discord que diga "Fundador". Este rol debe ser vitalicio (siempre que mantengan la suscripción) y darles acceso a un canal de chat contigo y Edu.
   * Voto en Funciones: Ellos deciden qué comando nuevo programa Edu cada mes.
 * Estrategia de Marketing: "Solo para los primeros 50/100 suscriptores". Genera urgencia. Diles que este precio nunca volverá a existir.
Fase 2: La Segmentación (Subida Gradual)
Una vez alcances el cupo de la Fase 1, cierras ese Tier para nuevos miembros y creas los niveles estándar. Los antiguos mantienen su precio (loyalty reward).
 * Tier 1: "Melómano" - $3.50 USD/mes.
   * Funciones premium básicas (Calidad de audio, 24/7).
 * Tier 2: "Pro-DJ" - $6.00 USD/mes.
   * Multiservidor: Capacidad de activar las funciones premium en hasta 3 servidores diferentes.
   * Prioridad de Soporte: Edu les arregla errores de forma prioritaria.
   * Más playlists: hoy el Fundador ya guarda hasta 500 (gratis: 50). Nunca prometer "ilimitadas": hay un tope de seguridad.
Fase 3: Escalamiento y "Comodidad"
Cuando el bot sea estable y la IP de tu casa esté al límite, necesitarán mudarse a un VPS (servidor pago). Aquí el precio sube por necesidad técnica.
 * Tier 3: "Sponsor Oficial" - $10.00+ USD/mes.
   * Bot Personalizado: Si Edu puede, ofrece una instancia del bot con el nombre y la imagen que el usuario quiera para su servidor privado.
   * Publicidad: Si tienes canales de contenido, menciónalos como patrocinadores.
Implementación Paso a Paso (Checklist para Edu y Tú)
 * Configuración de Cobro: Patreon se queda con una comisión. Asegúrense de configurar los pagos para que se cobren al momento de unirse (Charge up front), para evitar que la gente use el bot un mes y cancele antes de pagar.
 * Webhook de Integración: Edu debe conectar la API de Patreon con el bot. Cuando el estado del pago sea "declined", el bot debe quitar automáticamente los privilegios premium al usuario.
 * Transparencia Cruda: Si YouTube banea el bot, comuníquenlo de inmediato. En el marketing, vende que el dinero se usa para "mantener la resistencia contra las grandes plataformas". A la gente le gusta esa narrativa.
 * Ajuste de Precios: No subas el precio de los que ya pagan. Sube el precio para los nuevos. Esto evita que la gente se dé de baja y asegura un flujo de caja constante.
Advertencia de Realismo
Si el bot crece mucho, la conexión de tu casa no va a aguantar el bitrate de 50 servidores streameando a la vez. Ten planeado el salto a un VPS de $5 o $10 USD (como DigitalOcean o Linode) en cuanto el Patreon genere más de $30 USD al mes. Lo que sobre es ganancia neta para ustedes.