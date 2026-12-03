'use client'

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'

interface Props {
  name: string
  active: boolean
  onClose: () => void
  onConfirm: () => void
}

export default function HrEmployeeStatusDialog({ name, active, onClose, onConfirm }: Props) {
  const action = active ? 'Deactivate' : 'Reactivate'
  return (
    <AlertDialog open onOpenChange={open => { if (!open) onClose() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{action} {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This will mark {name} as {active ? 'inactive' : 'active'} in the HR roster.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>Confirm {active ? 'deactivation' : 'reactivation'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
