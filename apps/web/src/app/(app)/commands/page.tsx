import { Suspense } from 'react';
import { LiveMap } from '@/components/map/LiveMap';

/**
 * «إرسال الأوامر» is a route of its own, drawn the way «تفعيل جهاز GPS» is: the map keeps its place and
 * the list column turns into the screen. Nothing is a modal over the map, and the back button brings the
 * vehicle list back exactly as it was.
 */
export default function CommandsPage() {
  return <Suspense><LiveMap variant="commands" /></Suspense>;
}
