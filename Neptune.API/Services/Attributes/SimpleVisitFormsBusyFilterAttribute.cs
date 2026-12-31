using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Neptune.EFModels.Entities;

namespace Neptune.API.Services.Attributes;

/// <summary>
/// NPT-1147: answers 409 with a message, in the same shape as a validation failure, when a write
/// couldn't get its jurisdiction's Simple Visit Forms lock (<see cref="SimpleVisitForms.RunLockedAsync{T}"/>),
/// which would otherwise be a 500. Nothing was written; the caller can try again.
/// </summary>
public class SimpleVisitFormsBusyFilterAttribute : ExceptionFilterAttribute
{
    public override void OnException(ExceptionContext context)
    {
        if (context.Exception is not SimpleVisitFormsBusyException)
        {
            return;
        }

        var modelState = new ModelStateDictionary();
        modelState.AddModelError("Busy", context.Exception.Message);
        context.Result = new ConflictObjectResult(new SerializableError(modelState));
        context.ExceptionHandled = true;
    }
}
