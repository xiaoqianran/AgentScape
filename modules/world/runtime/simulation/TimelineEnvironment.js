import {z} from 'zod';
const unit=z.number().min(0).max(1);
const windComponent=z.number().min(-100).max(100);
export const timelineEnvironmentSchema=z.object({
  cloudSeed:z.number().int().min(0).max(0xffffffff).optional(),
  weather:z.enum(['clear','rain','snow','fog','storm','dust']),daylight:unit,
  wind:z.tuple([windComponent,windComponent,windComponent]).optional(),
  precipitation:unit.optional(),humidity:unit.optional(),
  temperatureC:z.number().min(-273.15).max(1000).optional(),
  sunAzimuth:z.number().min(0).max(360).optional(),
  sunElevation:z.number().min(-90).max(90).optional()
});
