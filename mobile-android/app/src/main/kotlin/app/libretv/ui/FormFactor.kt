package app.libretv.ui

enum class FormFactor { PHONE, TV }

enum class LaunchEntry { PHONE, TV }

fun chooseFormFactor(entry: LaunchEntry, leanback: Boolean, touch: Boolean): FormFactor {
    if (entry == LaunchEntry.TV) return FormFactor.TV
    return if (leanback && !touch) FormFactor.TV else FormFactor.PHONE
}
