import { z } from 'zod'

const AbsolutePath = z
  .string()
  .min(1)
  .refine(
    (p) =>
      p.startsWith('/') || /^[a-zA-Z]:\\/.test(p) || /^[a-zA-Z]:\//.test(p),
    'must be an absolute path',
  )

export const DeviceDebugToggleSchema = z.tuple([
  z.looseObject({
    dirPath: AbsolutePath,
    appId: z.string().min(1),
    name: z.string().optional(),
  }),
])

export const DeviceDebugStatusSchema = z.tuple([])
export const DeviceDebugReloadSchema = z.tuple([])

export const DeviceDebugSourceSchema = z.tuple([
  z.string().min(1),
  z.unknown().optional(),
])

export const DeviceDebugDevtoolsViewSchema = z.tuple([
  z.looseObject({
    visible: z.boolean(),
    x: z.number(),
    y: z.number(),
    width: z.number().nonnegative(),
    height: z.number().nonnegative(),
    reload: z.boolean().optional(),
  }),
])
