import type { Instrumentation } from 'next'

export function register() {}

/**
 * Next.js calls this for any error a page, route handler or server action
 * throws without catching. It emails the owner (see lib/alerts.ts), so a
 * crash on the live site is known about before a customer reports it.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const { reportError } = await import('@/lib/alerts')
  await reportError(err, {
    where: `${request.method} ${request.path.split('?')[0]}`,
    context: {
      route: context.routePath,
      type: context.routeType,
      router: context.routerKind,
    },
  })
}
