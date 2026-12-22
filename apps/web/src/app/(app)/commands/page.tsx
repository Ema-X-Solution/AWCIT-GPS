import { CommandsPage } from '@/components/commands/CommandsPage';

/**
 * «إرسال الأوامر» is a page of its own, without the map: the reference opens it as a full screen, and
 * the table it draws needs the width. The rail stays, and the back arrow returns to the map.
 */
export default function CommandsRoute() {
  return <CommandsPage />;
}
