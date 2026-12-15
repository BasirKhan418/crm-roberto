import { notFound } from 'next/navigation';

import { ContactsDirectory } from '@/components/contacts/ContactsDirectory';
import { contactCategoryFromSlug } from '@/lib/contacts/categories';

/** /contacts/prospects, /contacts/owners…: one category of « Contacts & Entreprises ». */
export default async function ContactCategoryPage({ params }: { params: Promise<{ category: string }> }) {
  const category = contactCategoryFromSlug((await params).category);
  if (!category || category === 'suppliers') notFound();
  return <ContactsDirectory key={category} category={category} />;
}
